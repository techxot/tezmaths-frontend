// utils/dailyLimitsUtils.ts
import { ref, get, update } from 'firebase/database';
import { database } from '../firebase/firebaseConfig';
import { checkPremiumStatus } from './subscriptionUtils';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface DailyLimit {
  count: number;
  lastReset: number;
}

const isNewDay = (lastReset: number): boolean => {
  const lastResetDate = new Date(lastReset).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  return today > lastResetDate;
};

// OPTIMIZED: Cache battle limit in memory + AsyncStorage (12hr TTL)
let _cachedBattleLimit: number | null = null;
let _battleLimitFetchTime = 0;
const BATTLE_LIMIT_CACHE_TTL = 12 * 60 * 60 * 1000; // 12 hours

// OPTIMIZED: Cache daily limit state per user in memory to avoid repeated Firebase reads
let _dailyLimitCache: { userId: string; data: DailyLimit | null; fetchTime: number } | null = null;

const getDailyLimitCached = async (userId: string): Promise<DailyLimit | null> => {
  // 1. Serve from memory if fresh (valid for current session, invalidated on write)
  if (_dailyLimitCache && _dailyLimitCache.userId === userId && _dailyLimitCache.data) {
    return _dailyLimitCache.data;
  }

  // 2. Serve from AsyncStorage (survives app restarts today)
  try {
    const raw = await AsyncStorage.getItem(`dailyLimit_battle_${userId}`);
    if (raw) {
      const parsed: DailyLimit = JSON.parse(raw);
      if (parsed && !isNewDay(parsed.lastReset)) {
        _dailyLimitCache = { userId, data: parsed, fetchTime: Date.now() };
        return parsed;
      }
    }
  } catch (_) {}

  // 3. Fetch from Firebase
  const limitRef = ref(database, `users/${userId}/meta/dailyLimits/battle`);
  const snapshot = await get(limitRef);

  if (!snapshot.exists()) {
    _dailyLimitCache = { userId, data: null, fetchTime: Date.now() };
    return null;
  }

  const data: DailyLimit = snapshot.val();
  _dailyLimitCache = { userId, data, fetchTime: Date.now() };
  try {
    await AsyncStorage.setItem(`dailyLimit_battle_${userId}`, JSON.stringify(data));
  } catch (_) {}
  return data;
};

const invalidateDailyLimitCache = (userId?: string) => {
  _dailyLimitCache = null;
  if (userId) {
    AsyncStorage.removeItem(`dailyLimit_battle_${userId}`).catch(() => {});
  }
};

const getBattleLimit = async (): Promise<number> => {
  const now = Date.now();
  
  // L1: In-memory cache
  if (_cachedBattleLimit !== null && now - _battleLimitFetchTime < BATTLE_LIMIT_CACHE_TTL) {
    return _cachedBattleLimit;
  }

  // L2: AsyncStorage cache
  try {
    const cached = await AsyncStorage.getItem('battleLimitCache');
    const cachedTime = await AsyncStorage.getItem('battleLimitCacheTime');
    if (cached && cachedTime && now - parseInt(cachedTime) < BATTLE_LIMIT_CACHE_TTL) {
      _cachedBattleLimit = parseInt(cached);
      _battleLimitFetchTime = now;
      return _cachedBattleLimit;
    }
  } catch { /* cache miss */ }

  // L3: Firebase read
  try {
    const locksRef = ref(database, 'featureLocks/battle');
    const snapshot = await get(locksRef);
    if (snapshot.exists()) {
      const data = snapshot.val();
      _cachedBattleLimit = data.freeLimit || 3;
    } else {
      _cachedBattleLimit = 3;
    }
    _battleLimitFetchTime = now;
    
    // Persist to AsyncStorage
    try {
      await AsyncStorage.setItem('battleLimitCache', _cachedBattleLimit.toString());
      await AsyncStorage.setItem('battleLimitCacheTime', now.toString());
    } catch { /* non-critical */ }
    
    return _cachedBattleLimit;
  } catch (error) {
    console.error('Error getting battle limit:', error);
    return _cachedBattleLimit ?? 3;
  }
};

export const canPlayBattle = async (userId: string, limit?: number): Promise<boolean> => {
  try {
    const isPremium = await checkPremiumStatus(userId);
    if (isPremium) return true;

    const dailyLimit = await getDailyLimitCached(userId);

    if (!dailyLimit) return true;

    if (isNewDay(dailyLimit.lastReset)) {
      const limitRef = ref(database, `users/${userId}/meta/dailyLimits/battle`);
      await update(limitRef, { count: 0, lastReset: Date.now() });
      invalidateDailyLimitCache(userId);
      return true;
    }

    const resolvedLimit = limit ?? await getBattleLimit();
    return dailyLimit.count < resolvedLimit;
  } catch (error) {
    console.error('Error checking if user can play battle:', error);
    return true;
  }
};

export const incrementBattleCount = async (userId: string): Promise<void> => {
  try {
    const limitRef = ref(database, `users/${userId}/meta/dailyLimits/battle`);
    const dailyLimit = await getDailyLimitCached(userId);

    if (!dailyLimit) {
      await update(limitRef, { count: 1, lastReset: Date.now() });
      invalidateDailyLimitCache(userId);
      return;
    }

    if (isNewDay(dailyLimit.lastReset)) {
      await update(limitRef, { count: 1, lastReset: Date.now() });
    } else {
      await update(limitRef, {
        count: dailyLimit.count + 1,
        lastReset: dailyLimit.lastReset,
      });
    }
    invalidateDailyLimitCache(userId);
  } catch (error) {
    console.error('Error incrementing battle count:', error);
  }
};

export const getRemainingBattles = async (userId: string): Promise<number> => {
  try {
    const isPremium = await checkPremiumStatus(userId);
    if (isPremium) return -1;

    const dailyLimit = await getDailyLimitCached(userId);
    const limit = await getBattleLimit();

    if (!dailyLimit) return limit;

    if (isNewDay(dailyLimit.lastReset)) return limit;

    return Math.max(0, limit - dailyLimit.count);
  } catch (error) {
    console.error('Error getting remaining battles:', error);
    return 0;
  }
};

export const resetDailyLimits = async (userId: string): Promise<void> => {
  try {
    const limitsRef = ref(database, `users/${userId}/meta/dailyLimits`);
    await update(limitsRef, {
      battle: { count: 0, lastReset: Date.now() },
    });
    invalidateDailyLimitCache(userId);
  } catch (error) {
    console.error('Error resetting daily limits:', error);
  }
};

export const getBattleStats = async (userId: string, limit?: number): Promise<{
  todayCount: number;
  remainingCount: number;
  limit: number;
  isPremium: boolean;
  lastReset: number;
}> => {
  try {
    const isPremium = await checkPremiumStatus(userId);
    const resolvedLimit = limit ?? await getBattleLimit();

    const dailyLimit = await getDailyLimitCached(userId);

    if (!dailyLimit) {
      return {
        todayCount: 0,
        remainingCount: isPremium ? -1 : resolvedLimit,
        limit: resolvedLimit,
        isPremium,
        lastReset: 0,
      };
    }

    const todayCount = isNewDay(dailyLimit.lastReset) ? 0 : dailyLimit.count;
    const remainingCount = isPremium ? -1 : Math.max(0, resolvedLimit - todayCount);

    return {
      todayCount,
      remainingCount,
      limit: resolvedLimit,
      isPremium,
      lastReset: dailyLimit.lastReset,
    };
  } catch (error) {
    console.error('Error getting battle stats:', error);
    return {
      todayCount: 0,
      remainingCount: 0,
      limit: 3,
      isPremium: false,
      lastReset: 0,
    };
  }
};
