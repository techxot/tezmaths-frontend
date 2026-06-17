import { get, ref, set } from "firebase/database";
import RazorpayCheckout from "react-native-razorpay";
import { database } from "../firebase/firebaseConfig";
import { auth } from "../firebase/firebaseConfig";
import {
  activateSubscription,
  checkPremiumStatus,
  clearPremiumCache,
} from "./subscriptionUtils";

// ─── Point to your Express backend ───────────────────────────────────────────
// const API_BASE = "https://tezmaths-backend.autobuysell.in/api";
// const API_BASE = "http://10.0.2.2:5000/api";
const API_BASE = "https://tezmaths-prod.up.railway.app/api";

export const callAPI = async (endpoint: string, data: object): Promise<any> => {
  const user = auth.currentUser;
  if (!user) throw new Error("Session expired. Please log in again.");

  const idToken = await user.getIdToken(true);

  const res = await fetch(`${API_BASE}/${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ data }),
  });

  // Parse response safely — never crashes on HTML responses
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch (_) {
    throw new Error(
      `Server error (${res.status}): Unexpected response from server`,
    );
  }

  if (!res.ok || json.error) {
    throw new Error(
      json.error?.message ||
        json.error?.status ||
        `Request failed: ${res.status}`,
    );
  }

  return json.result;
};

// Keep backward compat alias
export const callCloudFunction = (name: string, data: object) =>
  callAPI(name, data);

const RAZORPAY_KEY =
  process.env.EXPO_PUBLIC_RAZORPAY_KEY || "rzp_live_Seqt6OOrHHcLci";

export interface PaymentOptions {
  userId: string;
  planId: string;
  duration: "monthly" | "yearly";
  amount: number;
  userName: string;
  userEmail: string;
}

export const initiatePayment = async (
  options: PaymentOptions,
): Promise<boolean> => {
  const { planId } = options;

  const snap = await get(ref(database, `subscriptionPricing/${planId}`));
  const planData = snap.val();
  const razorpayPlanId: string | undefined = planData?.razorpayPlanId;

  if (razorpayPlanId) {
    return await runSubscriptionFlow({ ...options, razorpayPlanId });
  } else {
    return await runOneTimeFlow(options);
  }
};

// ─── Subscription flow ────────────────────────────────────────────────────────
const runSubscriptionFlow = async (
  options: PaymentOptions & { razorpayPlanId: string },
): Promise<boolean> => {
  const {
    userId,
    planId,
    duration,
    amount,
    userName,
    userEmail,
    razorpayPlanId,
  } = options;

  if (!auth.currentUser)
    throw new Error("Session expired. Please log in again.");
  await auth.currentUser.getIdToken(true).catch(() => {
    throw new Error("Authentication failed. Please log in again and retry.");
  });

  let subscriptionId: string;
  try {
    const result = await callAPI("payments/create-subscription", {
      duration,
      userId,
      razorpayPlanId,
    });
    subscriptionId = result.subscriptionId;
  } catch (err: any) {
    const msg =
      err?.message ||
      "Could not initialize subscription. Check Razorpay plan status.";
    await savePaymentRecord(userId, {
      error: msg,
      planId,
      duration,
      amount,
      status: "failed",
      timestamp: Date.now(),
    });
    throw new Error(msg);
  }

  try {
    const data: any = await RazorpayCheckout.open({
      key: RAZORPAY_KEY,
      subscription_id: subscriptionId,
      name: "TezMaths",
      description: `${planId} – ${duration} plan`,
      prefill: { email: userEmail, contact: "", name: userName },
      theme: { color: "#F97316" },
    });

    await savePaymentRecord(userId, {
      paymentId: data.razorpay_payment_id,
      subscriptionId,
      amount,
      planId,
      duration,
      status: "success",
      timestamp: Date.now(),
    });

    await set(
      ref(database, `users/${userId}/razorpaySubscriptionId`),
      subscriptionId,
    );

    await clearPremiumCache(userId);
    return true;
  } catch (err: any) {
    const cancelled =
      err?.code === "PAYMENT_CANCELLED" ||
      String(err?.description || "")
        .toLowerCase()
        .includes("cancel");
    if (cancelled) throw new Error("CANCELLED");

    const msg =
      err?.error?.description ||
      err?.description ||
      err?.message ||
      "Payment was declined by Razorpay";
    await savePaymentRecord(userId, {
      error: msg,
      subscriptionId,
      planId,
      duration,
      amount,
      status: "failed",
      timestamp: Date.now(),
    });
    throw new Error(msg);
  }
};

// ─── One-time payment flow ────────────────────────────────────────────────────
const runOneTimeFlow = async (options: PaymentOptions): Promise<boolean> => {
  const { userId, planId, duration, amount, userName, userEmail } = options;

  if (!auth.currentUser)
    throw new Error("Session expired. Please log in again.");
  await auth.currentUser.getIdToken(true).catch(() => {
    throw new Error("Authentication failed. Please log in again and retry.");
  });

  let orderId: string;
  try {
    const result = await callAPI("payments/create-order", {
      amount,
      userId,
      planId,
      duration,
    });
    orderId = result.orderId;
  } catch (err: any) {
    throw new Error(err?.message || "Could not create payment order");
  }

  try {
    const data: any = await RazorpayCheckout.open({
      key: RAZORPAY_KEY,
      order_id: orderId,
      amount: amount * 100,
      currency: "INR",
      name: "TezMaths",
      description: `${planId} – ${duration} plan`,
      prefill: { email: userEmail, contact: "", name: userName },
      theme: { color: "#F97316" },
    });

    await savePaymentRecord(userId, {
      paymentId: data.razorpay_payment_id,
      orderId,
      amount,
      planId,
      duration,
      status: "success",
      timestamp: Date.now(),
    });

    await clearPremiumCache(userId);
    return true;
  } catch (err: any) {
    const cancelled =
      err?.code === "PAYMENT_CANCELLED" ||
      String(err?.description || "")
        .toLowerCase()
        .includes("cancel");
    if (cancelled) throw new Error("CANCELLED");

    const msg = err?.description || err?.message || "Payment was declined";
    await savePaymentRecord(userId, {
      error: msg,
      orderId,
      planId,
      duration,
      amount,
      status: "failed",
      timestamp: Date.now(),
    });
    throw new Error(msg);
  }
};

const savePaymentRecord = async (userId: string, data: object) => {
  try {
    await set(ref(database, `users/${userId}/payments/${Date.now()}`), data);
  } catch (_) {}
};

export { checkPremiumStatus as checkPremium };
