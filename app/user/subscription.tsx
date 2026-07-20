// app/user/subscription.tsx
import { FontAwesome5 } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ImageBackground,
  Modal,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { auth } from "../../firebase/firebaseConfig";
import { initiatePayment } from "../../utils/paymentUtils";
import { checkPremiumStatus, getSubscriptionDetails, clearPremiumCache } from "../../utils/subscriptionUtils";
import { useTheme } from "../../contexts/ThemeContext";

const BENEFITS: Record<string, string[]> = {
  monthly: [
    "Full Ad-Free Experience",
    "x100+ Calculation Videos",
    "10,000+ Quizzes",
    "Level Wise Questions",
    "Random Battle (Unlimited)",
    "Leaderboards & Progress Charts",
    "Specific Topic & Time & Level wise Practice Mode",
    "Customisable Avatars & Themes",
    "Daily Streak Rewards & XP Boosts",
  ],
  yearly: [
    "Full Ad-Free Experience",
    "100+ Calculation Videos",
    "100,000+ Quizzes",
    "Level Wise Questions",
    "Random Battle (Unlimited)",
    "Leaderboards & Progress Charts",
    "Specific Topic & Time & Level wise Practice Mode",
    "Customisable Avatars & Themes",
    "Daily Streak Rewards & XP Boosts",
  ],
  default: [
    "Full Ad-Free Experience",
    "10,000+ Quizzes",
    "Level Wise Questions",
    "Random Battle (Unlimited)",
    "Leaderboards & Progress Charts",
    "Customisable Avatars & Themes",
    "Daily Streak Rewards & XP Boosts",
  ],
};

interface PricingPlan {
  id: string;
  label: string;
  price: number;
  duration: string;
  discount: number;
  enabled: boolean;
  benefits: string[];
}

const DEFAULT_PRICING: PricingPlan[] = [
  { id: "monthly", label: "Monthly", price: 49, duration: "monthly", discount: 0, enabled: true, benefits: [] },
  { id: "yearly", label: "Yearly", price: 299, duration: "yearly", discount: 49, enabled: true, benefits: [] },
];

const BenefitRow = ({ benefit }: { benefit: string }) => {
  const isCrossed = benefit.startsWith("x");
  const text = isCrossed ? benefit.substring(1).trim() : benefit.trim();
  return (
    <View className="flex-row items-start mb-2">
      <Text className={`mr-2 text-sm font-bold ${isCrossed ? "text-red-500" : "text-green-600"}`}>
        {isCrossed ? "✕" : "✓"}
      </Text>
      <Text className="flex-1 text-gray-700 dark:text-gray-300 text-sm leading-5">{text}</Text>
    </View>
  );
};

export default function SubscriptionScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [isPremium, setIsPremium] = useState(false);
  const [subscriptionDetails, setSubscriptionDetails] = useState<any>(null);
  const [plans, setPlans] = useState(DEFAULT_PRICING);
  const [cancelling, setCancelling] = useState(false); // ← ADDED

  useEffect(() => {
    loadUserStatus();
  }, []);

  const loadUserStatus = async () => {
    const user = auth.currentUser;
    if (!user) { setLoading(false); return; }
    try {
      const premium = await checkPremiumStatus(user.uid);
      setIsPremium(premium);
      if (premium) {
        const details = await getSubscriptionDetails(user.uid);
        setSubscriptionDetails(details);
      }

      // OPTIMIZED: Cache subscriptionPricing in AsyncStorage (24hr TTL)
      // This data changes rarely (maybe once per quarter)
      const { get, ref } = await import("firebase/database");
      const { database } = await import("../../firebase/firebaseConfig");
      const AsyncStorageModule = await import("@react-native-async-storage/async-storage");
      const AsyncStorageDefault = AsyncStorageModule.default;

      const PRICING_CACHE_KEY = "subscriptionPricingCache";
      const PRICING_CACHE_TIME_KEY = "subscriptionPricingCacheTime";
      const PRICING_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

      let pricingData = null;
      try {
        const cachedPricing = await AsyncStorageDefault.getItem(PRICING_CACHE_KEY);
        const cachedTime = await AsyncStorageDefault.getItem(PRICING_CACHE_TIME_KEY);
        if (cachedPricing && cachedTime) {
          const age = Date.now() - parseInt(cachedTime);
          if (age < PRICING_CACHE_TTL) {
            pricingData = JSON.parse(cachedPricing);
          }
        }
      } catch { /* cache miss, fetch from Firebase */ }

      if (!pricingData) {
        const snap = await get(ref(database, "subscriptionPricing"));
        if (snap.exists()) {
          pricingData = snap.val();
          // Cache for next time
          try {
            await AsyncStorageDefault.setItem(PRICING_CACHE_KEY, JSON.stringify(pricingData));
            await AsyncStorageDefault.setItem(PRICING_CACHE_TIME_KEY, Date.now().toString());
          } catch { /* non-critical */ }
        }
      }

      if (pricingData) {
        const fromDB = Object.entries(pricingData)
          .filter(([, p]: [string, any]) => p.enabled !== false)
          .map(([id, p]: [string, any]) => ({
            id,
            label: p.label || id,
            price: p.price ?? 0,
            duration: p.duration || id,
            discount: p.discount || 0,
            enabled: true,
            benefits: Array.isArray(p.benefits) ? p.benefits : [],
          }));
        if (fromDB.length > 0) setPlans(fromDB);
      }
    } catch (e) {
      console.error("Error loading user status:", e);
    } finally {
      setLoading(false);
    }
  };

  const handleSubscribe = async (planId: string, duration: string, price: number, label: string) => {
    const user = auth.currentUser;
    if (!user) { Alert.alert("Error", "Please login first"); return; }

    Alert.alert(
      "Confirm Subscription",
      `Subscribe for ₹${price}/${label}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Pay Now",
          onPress: async () => {
            setProcessing(true);
            setProcessingId(planId);
            try {
              const success = await initiatePayment({
                userId: user.uid,
                planId,
                duration: duration as "monthly" | "yearly",
                amount: price,
                userName: user.displayName || "User",
                userEmail: user.email || "",
              });

              if (success) {
                Alert.alert(
                  "Payment Received ✅",
                  "Premium access will activate in a few moments.",
                  [
                    {
                      text: "OK",
                      onPress: async () => {
                        await new Promise((resolve) => setTimeout(resolve, 3000));
                        await loadUserStatus();
                        router.replace("/user/home");
                      },
                    },
                  ]
                );
              }
            } catch (error: any) {
              // Silently ignore user-cancelled sheet
              if (error?.message === "CANCELLED") return;

              // Show the ACTUAL Razorpay / network error so you can diagnose it
              Alert.alert(
                "Payment Failed ❌",
                error?.message || "Something went wrong. Please try again.",
                [{ text: "OK" }]
              );
            } finally {
              setProcessing(false);
              setProcessingId(null);
            }
          },
        },
      ]
    );
  };

  // NEW: Cancel Functionality
  const handleCancelSubscription = () => {
    const user = auth.currentUser;
    if (!user) return;

    Alert.alert(
      "Cancel Auto-Renewal",
      "Are you sure you want to cancel your subscription? You will keep premium access until the end of your current billing period.",
      [
        { text: "No, Keep It", style: "cancel" },
        {
          text: "Yes, Cancel",
          style: "destructive",
          onPress: async () => {
            setCancelling(true);
            try {
              const { callAPI } = await import("../../utils/paymentUtils");

              await callAPI("payments/cancel-subscription", {
                userId: user.uid,
              });

              Alert.alert(
                "Cancelled",
                "Your subscription auto-renewal has been cancelled successfully."
              );

              await clearPremiumCache(user.uid);
              setTimeout(() => loadUserStatus(), 500);
            } catch (error: any) {
              console.error("Cancel Error:", error);
              Alert.alert(
                "Error",
                error.message || "Failed to cancel subscription. Please try again."
              );
            } finally {
              setCancelling(false);
            }
          }
        },
      ]
    );
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-white dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F05A2A" />
        <Text className="text-gray-500 dark:text-gray-400 text-sm mt-4">Loading...</Text>
      </View>
    );
  }

  // ─── Already Premium View ──────────────────────────────────────────────────
  if (isPremium && subscriptionDetails) {
    const endDate = new Date(subscriptionDetails.endDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    endDate.setHours(0, 0, 0, 0);
    const daysLeft = Math.max(0, Math.ceil(
      (endDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
    ));

    return (
      <View className="flex-1 bg-white dark:bg-dark-bg">
        <ImageBackground
          source={require("../../assets/gradient.jpg")}
          style={{ overflow: "hidden", marginTop: 20 }}
        >
          <View className="px-4 py-8">
            <Text className="text-white text-3xl font-black text-center">
              Your Plan
            </Text>
          </View>
        </ImageBackground>
        <ScrollView className="flex-1 px-6 py-8">
          <View className="rounded-3xl p-6 mb-6 items-center" style={{ backgroundColor: "#76184F" }}>
            <FontAwesome5 name="crown" size={52} color="#FEF4EC" />
            <Text className="text-white text-2xl font-black mt-4 tracking-wide">
              {subscriptionDetails.subscriptionLabel?.toUpperCase() ||
                (subscriptionDetails.duration === "yearly"
                  ? "YEARLY"
                  : subscriptionDetails.duration === "monthly"
                    ? "MONTHLY"
                    : subscriptionDetails.plan?.toUpperCase() || "PREMIUM")} MEMBER
            </Text>
            <View className="h-px bg-white/30 w-full my-4" />
            <Text className="text-white/90 text-sm">
              Expires: {endDate.toLocaleDateString("en-IN")}
            </Text>

            {/* Show status text if auto-renew is off */}
            {subscriptionDetails.autoRenew === false && (
              <Text className="text-red-300 text-xs font-bold mt-2 bg-black/20 px-3 py-1 rounded-full">
                Auto-Renew Cancelled
              </Text>
            )}
          </View>

          <View className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-2xl p-4 mb-6">
            <Text className="text-green-700 dark:text-green-400 font-bold text-center text-sm">
              ✓ You are enjoying all premium benefits
            </Text>
          </View>

          {/* ADDED: Cancel Button */}
          {subscriptionDetails.autoRenew !== false && (
            <TouchableOpacity
              className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 py-4 rounded-2xl mb-4"
              onPress={handleCancelSubscription}
              disabled={cancelling}
            >
              {cancelling ? (
                <ActivityIndicator color="#DC2626" />
              ) : (
                <Text className="text-red-600 dark:text-red-400 text-center font-bold">Cancel Auto-Renewal</Text>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity className="bg-custom-gray dark:bg-dark-surface py-4 rounded-2xl" onPress={() => router.replace("/user/home")}>
            <Text className="text-gray-700 dark:text-gray-300 text-center font-bold">Go Back</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    );
  }

  // ─── Plan Cards (Not Premium) ──────────────────────────────────────────────
  return (
    <View className="flex-1 bg-white dark:bg-dark-bg">
      {processing && (
        <Modal transparent visible animationType="fade">
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}>
            <View className="bg-white dark:bg-dark-surface rounded-3xl p-8 items-center mx-8">
              <ActivityIndicator size="large" color="#F05A2A" />
              <Text className="text-gray-800 dark:text-gray-100 font-bold mt-4 text-center">
                Processing payment...
              </Text>
            </View>
          </View>
        </Modal>
      )}

      <ImageBackground
        source={require("../../assets/gradient.jpg")}
        style={{ overflow: "hidden", marginTop: 20 }}
      >
        <View className="px-4 py-6">
          <Text className="text-white text-2xl font-black text-center tracking-wide">
            Plans & Pricing
          </Text>
        </View>
      </ImageBackground>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-5 pt-8 pb-10">
          <View className="items-center mb-8">
            <Text className="text-custom-purple dark:text-[#B84C8A] text-3xl font-bold text-center mb-2">
              Choose Your Plan
            </Text>
            <Text className="text-gray-400 dark:text-gray-400 text-center italic text-sm leading-5">
              Unlock your true potential and boost{"\n"}your brain power.
            </Text>
          </View>

          {plans.map((plan) => (
            <View
              key={plan.id}
              className="rounded-3xl mb-6 overflow-hidden"
              style={{ backgroundColor: isDark ? "#25253A" : "#FEF4EC", borderWidth: 2, borderColor: isDark ? "#374151" : "#FDBA74" }}
            >
              <View
                className="items-center py-5"
                style={{ borderBottomWidth: 2, borderBottomColor: isDark ? "#374151" : "#FDBA74" }}
              >
                {plan.discount > 0 ? (
                  <>
                    <Text
                      className="text-lg font-bold text-gray-400 dark:text-gray-500"
                      style={{ textDecorationLine: "line-through" }}
                    >
                      ₹{plan.price}/{plan.label}
                    </Text>
                    <Text className="font-black text-3xl mt-1" style={{ color: "#F05A2A" }}>
                      ₹{Math.round(plan.price * (1 - plan.discount / 100))}/{plan.label}
                    </Text>
                    <View className="bg-green-500 px-4 py-1 rounded-full mt-2">
                      <Text className="text-white font-bold text-xs">
                        Save {plan.discount}%
                      </Text>
                    </View>
                  </>
                ) : (
                  <Text className="font-black text-3xl" style={{ color: "#F05A2A" }}>
                    ₹{plan.price}/{plan.label}
                  </Text>
                )}
              </View>

              <View className="px-6 pt-5 pb-4">
                {(plan.benefits && plan.benefits.length > 0 ? plan.benefits : BENEFITS[plan.duration] || BENEFITS["default"]).map((b, i) => (
                  <BenefitRow key={i} benefit={b} />
                ))}
              </View>

              <View className="px-6 pb-6">
                <TouchableOpacity
                  className="py-4 rounded-2xl items-center"
                  style={{ backgroundColor: "#F05A2A" }}
                  onPress={() => {
                    const finalPrice = plan.discount > 0 ? Math.round(plan.price * (1 - plan.discount / 100)) : plan.price;
                    handleSubscribe(plan.id, plan.duration, finalPrice, plan.label);
                  }}
                  activeOpacity={0.85}
                  disabled={processing}
                >
                  <Text className="text-white font-black text-base">
                    {processingId === plan.id ? "Processing..." : "Subscribe Now"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
