// app/user/subscription.tsx
import { FontAwesome, FontAwesome5, Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
  { id: "1-month", label: "Monthly", price: 149, duration: "monthly", discount: 67, enabled: true, benefits: [] },
  { id: "yearly", label: "Yearly", price: 499, duration: "yearly", discount: 40, enabled: true, benefits: [] },
];

const BenefitRow = ({ benefit }: { benefit: string }) => {
  const isCrossed = benefit.startsWith("x");
  const text = isCrossed ? benefit.substring(1).trim() : benefit.trim();
  return (
    <View className="flex-row items-start mb-2">
      <Text className={`mr-2 text-[13px] font-bold ${isCrossed ? "text-red-500" : "text-green-600"}`}>
        {isCrossed ? "✕" : "✓"}
      </Text>
      <Text className="flex-1 text-text-secondary dark:text-dark-text-secondary text-[13px] leading-5">{text}</Text>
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

      // Fetch subscriptionPricing via REST API (server-cached, zero Firebase bandwidth)
      const { contentApi } = await import("../../utils/contentApi");
      const AsyncStorageModule = await import("@react-native-async-storage/async-storage");
      const AsyncStorageDefault = AsyncStorageModule.default;

      const PRICING_CACHE_KEY = "subscriptionPricingCache_v2";
      const PRICING_CACHE_TIME_KEY = "subscriptionPricingCacheTime_v2";
      const PRICING_CACHE_TTL = 12 * 60 * 60 * 1000; // 12 hours TTL

      // Bust legacy unversioned cache so updating users get fresh live prices immediately
      AsyncStorageDefault.removeItem("subscriptionPricingCache").catch(() => {});
      AsyncStorageDefault.removeItem("subscriptionPricingCacheTime").catch(() => {});

      let pricingData = null;
      try {
        const cachedPricing = await AsyncStorageDefault.getItem(PRICING_CACHE_KEY);
        const cachedTime = await AsyncStorageDefault.getItem(PRICING_CACHE_TIME_KEY);
        if (cachedPricing && cachedTime) {
          const age = Date.now() - parseInt(cachedTime, 10);
          if (age < PRICING_CACHE_TTL) {
            pricingData = JSON.parse(cachedPricing);
          }
        }
      } catch { /* cache miss */ }

      if (!pricingData) {
        const config = await contentApi.getAppConfig();
        pricingData = config?.subscriptionPricing ?? null;
        if (pricingData) {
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
      <View className="flex-1 justify-center items-center bg-background dark:bg-dark-bg">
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
      <View className="flex-1 bg-background dark:bg-dark-bg">
        <LinearGradient
          colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
          className="h-[72px]"
        >
          <View className="flex-1 justify-center items-center">
            <Text className="text-white text-2xl font-black tracking-tight">
              Your Plan
            </Text>
          </View>
        </LinearGradient>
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
    <View className="flex-1 bg-background dark:bg-dark-bg">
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

      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
        className="h-[72px]"
      >
        <View className="flex-1 justify-center items-center">
          <Text className="text-white text-2xl font-black tracking-tight">
            Plans & Pricing
          </Text>
        </View>
      </LinearGradient>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-5 pt-8 pb-10">
          <View className="items-center mb-8">
            <Text className="text-3xl font-bold text-center mb-2">
              <Text className="text-custom-purple dark:text-dark-text-primary font-black">Choose Your </Text>
              <Text className="text-primary">Plan</Text>
            </Text>
            <Text className="text-text-muted dark:text-dark-text-muted text-center italic text-[12px] leading-5">
              Unlock your true potential and boost{"\n"}your brain power.
            </Text>
          </View>

          {plans.map((plan) => (
            <View
              key={plan.id}
              className="rounded-2xl mb-6 overflow-hidden border border-border-warm dark:border-dark-border bg-surface dark:bg-dark-surface"
              style={{ shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: isDark ? 0.3 : 0.08, shadowRadius: 6, elevation: 3 }}
            >
              <View className="items-center py-5 px-4">
                {plan.discount > 0 ? (
                  <View className="items-center">
                    <Text
                      className="text-[14px] font-bold text-text-muted dark:text-dark-text-muted"
                      style={{ textDecorationLine: "line-through" }}
                    >
                      ₹{plan.price}/{plan.label}
                    </Text>
                    <View className="flex-row items-center mt-1">
                      <Text className="font-black text-[26px] text-primary">
                        ₹{Math.round(plan.price * (1 - plan.discount / 100))}/{plan.label}
                      </Text>
                      <View className="bg-green-500 px-3 py-1 rounded-full ml-3">
                        <Text className="text-white font-bold text-xs">
                          Save {plan.discount}%
                        </Text>
                      </View>
                    </View>
                  </View>
                ) : (
                  <Text className="font-black text-[26px] text-primary">
                    ₹{plan.price}/{plan.label}
                  </Text>
                )}
              </View>

              <View className="px-6 pt-4 pb-4">
                {(plan.benefits && plan.benefits.length > 0 ? plan.benefits : BENEFITS[plan.duration] || BENEFITS["default"]).map((b, i) => (
                  <BenefitRow key={i} benefit={b} />
                ))}
              </View>

              <View className="px-6 pb-6">
                <TouchableOpacity
                  onPress={() => {
                    const finalPrice = plan.discount > 0 ? Math.round(plan.price * (1 - plan.discount / 100)) : plan.price;
                    handleSubscribe(plan.id, plan.duration, finalPrice, plan.label);
                  }}
                  activeOpacity={0.85}
                  disabled={processing}
                  style={{ shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
                >
                  <LinearGradient
                    colors={["#FF5A1F", "#FF7200"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{ borderRadius: 14, overflow: "hidden", height: 48, opacity: processing ? 0.5 : 1 }}
                  >
                    <View className="flex-1 px-5 flex-row items-center justify-between">
                      <View className="flex-1" />
                      <Text className="text-white font-bold text-base">
                        {processingId === plan.id ? "Processing..." : "Subscribe Now"}
                      </Text>
                      <View className="flex-1 items-end">
                        <View className="w-6 h-6 rounded-full bg-surface items-center justify-center">
                          <Ionicons name="arrow-forward" size={15} color="#FF7A00" />
                        </View>
                      </View>
                    </View>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
