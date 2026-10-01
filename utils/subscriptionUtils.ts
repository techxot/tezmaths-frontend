// utils/subscriptionUtils.ts
import { ref, get, update } from "firebase/database";
import { database } from "../firebase/firebaseConfig";
import AsyncStorage from "@react-native-async-storage/async-storage";

export interface UserSubscription {
  isPremium: boolean;
  plan?: string;
  duration?: "monthly" | "yearly" | string;
  subscriptionLabel?: string;
  startDate?: number;
  endDate?: number;
  autoRenew?: boolean;
  status?: "active" | "expired" | "cancelled";
}

const CACHE_KEY = "subscriptionCache";
const CACHE_TIME_KEY = "subscriptionCacheTime";
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

/**
 * Clear premium status cache (call after payment/cancellation)
 */
export const clearPremiumCache = async (userId: string) => {
  try {
    await AsyncStorage.removeItem(`${CACHE_KEY}_${userId}`);
    await AsyncStorage.removeItem(`${CACHE_TIME_KEY}_${userId}`);
  } catch (error) {
    console.error("Error clearing premium cache:", error);
  }
};

/**
 * OPTIMIZED: Get full subscription details for a user with caching
 * Single source of truth — all other functions derive from this.
 * @param userId - Firebase user ID
 * @returns UserSubscription object
 */
export const getSubscriptionDetails = async (
  userId: string,
): Promise<UserSubscription> => {
  try {
    const cachedDetails = await AsyncStorage.getItem(`${CACHE_KEY}_${userId}`);
    const cachedTime = await AsyncStorage.getItem(
      `${CACHE_TIME_KEY}_${userId}`,
    );

    if (cachedDetails && cachedTime) {
      const age = Date.now() - parseInt(cachedTime);
      if (age < CACHE_DURATION) {
        const parsed: UserSubscription = JSON.parse(cachedDetails);

        if (parsed.isPremium && parsed.endDate && parsed.endDate < Date.now()) {
          await clearPremiumCache(userId); // bust cache, fall through to Firebase
        } else {
          return parsed;
        }
      }
    }

    // Cache miss - fetch from Firebase (subscription fields are in profile)
    const userRef = ref(database, `users/${userId}/profile`);
    const snapshot = await get(userRef);

    if (!snapshot.exists()) {
      const empty: UserSubscription = { isPremium: false };
      await _writeCache(userId, empty);
      return empty;
    }

    const data = snapshot.val();
    let isPremium: boolean = data.isPremium || false;
    const endDate: number | undefined = data.subscriptionEndDate;
    const status = data.subscriptionStatus || "inactive";

    if (isPremium && endDate && endDate < Date.now()) {
      await update(userRef, {
        isPremium: false,
        subscriptionStatus: "expired",
      });
      isPremium = false;
    }

    if (status === "cancelled" && endDate && endDate < Date.now()) {
      isPremium = false;
    }

    const details: UserSubscription = {
      isPremium,
      plan: data.subscriptionPlan,
      duration: data.subscriptionDuration,
      subscriptionLabel: data.subscriptionLabel,
      startDate: data.subscriptionStartDate,
      endDate,
      autoRenew: data.autoRenew ?? false,
      status: isPremium ? "active" : status,
    };

    await _writeCache(userId, details);
    return details;
  } catch (error) {
    console.error("Error getting subscription details:", error);
    return { isPremium: false };
  }
};

/**
 * Helper: Write subscription details to cache
 */
const _writeCache = async (userId: string, details: UserSubscription) => {
  try {
    await AsyncStorage.setItem(
      `${CACHE_KEY}_${userId}`,
      JSON.stringify(details),
    );
    await AsyncStorage.setItem(
      `${CACHE_TIME_KEY}_${userId}`,
      Date.now().toString(),
    );
  } catch (error) {
    console.error("Error writing subscription cache:", error);
  }
};

export const checkPremiumStatus = async (userId: string): Promise<boolean> => {
  const details = await getSubscriptionDetails(userId);
  return details.isPremium;
};

/**
 * Activate subscription after successful payment
 * @param userId - Firebase user ID
 * @param planId - Plan identifier (e.g., 'basic', 'premium')
 * @param duration - 'monthly' or 'yearly'
 * @returns true if successful, false otherwise
 */
export const activateSubscription = async (
  userId: string,
  planId: string,
  duration: "monthly" | "yearly",
): Promise<boolean> => {
  try {
    const startDate = Date.now();

    // Calculate end date accurately
    const endDate = new Date(startDate);
    if (duration === "yearly") {
      endDate.setFullYear(endDate.getFullYear() + 1);
    } else {
      endDate.setMonth(endDate.getMonth() + 1);
    }

    const userRef = ref(database, `users/${userId}/profile`);
    await update(userRef, {
      isPremium: true,
      subscriptionPlan: planId,
      subscriptionStartDate: startDate,
      subscriptionEndDate: endDate.getTime(),
      subscriptionStatus: "active",
      subscriptionDuration: duration,
      lastPaymentDate: startDate,
    });

    await clearPremiumCache(userId);
    return true;
  } catch (error) {
    console.error("Error activating subscription:", error);
    return false;
  }
};

export const cancelSubscription = async (userId: string): Promise<boolean> => {
  try {
    const userRef = ref(database, `users/${userId}/profile`);
    await update(userRef, {
      autoRenew: false,
      subscriptionStatus: "cancelled",
      cancelledAt: Date.now(),
    });

    await clearPremiumCache(userId);
    return true;
  } catch (error) {
    console.error("Error cancelling subscription:", error);
    return false;
  }
};

/**
 * OPTIMIZED: Check if subscription is expiring soon (within 3 days)
 * Uses cached subscription details to avoid extra fetch
 * @param userId - Firebase user ID
 * @returns true if expiring soon, false otherwise
 */
export const isSubscriptionExpiringSoon = async (
  userId: string,
): Promise<boolean> => {
  try {
    const details = await getSubscriptionDetails(userId);

    if (!details.isPremium || !details.endDate) return false;

    const threeDaysFromNow = Date.now() + 3 * 24 * 60 * 60 * 1000;
    return details.endDate < threeDaysFromNow && details.endDate > Date.now();
  } catch (error) {
    console.error("Error checking expiry:", error);
    return false;
  }
};

/**
 * OPTIMIZED: Get days remaining in subscription
 * Uses cached subscription details to avoid extra fetch
 * @param userId - Firebase user ID
 * @returns number of days remaining, or 0 if expired/no subscription
 */
export const getDaysRemaining = async (userId: string): Promise<number> => {
  try {
    const details = await getSubscriptionDetails(userId);

    if (!details.isPremium || !details.endDate) return 0;

    const daysRemaining = Math.ceil(
      (details.endDate - Date.now()) / (24 * 60 * 60 * 1000),
    );
    return Math.max(0, daysRemaining);
  } catch (error) {
    console.error("Error calculating days remaining:", error);
    return 0;
  }
};

/**
 * Central ad gate — import this wherever you need to decide whether to show an ad.
 * Returns true if ads should be shown (user is NOT premium).
 */
export const shouldShowAds = async (userId: string): Promise<boolean> => {
  const isPremium = await checkPremiumStatus(userId);
  return !isPremium;
};
