// utils/streakManager.js
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FB from './firebaseService';

const STREAK_CACHE_KEY = 'streakCache';
const STREAK_CACHE_TIME_KEY = 'streakCacheTime';
const STREAK_CACHE_DURATION = 60 * 60 * 1000;

const getLocalDateString = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const getDaysDiff = (fromDate, toDate) => {
    const from = new Date(fromDate + 'T00:00:00');
    const to = new Date(toDate + 'T00:00:00');
    return Math.floor((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
};

export const updateUserStreak = async () => {
    try {
        const userId = await FB.getCurrentUserId();

        // L1: UserListenerService in-memory cache — covers stats + progress, zero reads.
        // streak lives in stats, lastCompletionDate lives in progress — both streamed.
        const { default: UserListenerService } = await import('./UserListenerService');
        const cachedData = UserListenerService.getInstance().getLastData();

        let lastCompletionDate = cachedData?.lastCompletionDate ?? null;
        let currentStreak = cachedData?.streak || 0;

        // Check local AsyncStorage if listener cache didn't have lastCompletionDate
        if (!lastCompletionDate) {
            try {
                lastCompletionDate = await AsyncStorage.getItem('lastCompletionDate');
            } catch { /* no-op */ }
        }

        // L2: Firebase fallback — only if listener hasn't fired yet (first session)
        if (!cachedData || Object.keys(cachedData).length === 0) {
            const userData = await FB.getUserData(userId);
            if (!userData || Object.keys(userData).length === 0) {
                return { success: false, streak: 0 };
            }
            lastCompletionDate = userData.lastCompletionDate;
            currentStreak = userData.streak || 0;
        }

        const today = getLocalDateString();

        if (lastCompletionDate === today) {
            return {
                success: true,
                streak: currentStreak,
                alreadyPlayedToday: true
            };
        }

        let newStreak;

        if (!lastCompletionDate) {
            newStreak = 1;
        } else {
            const diffInDays = getDaysDiff(lastCompletionDate, today);

            if (diffInDays === 1) {
                newStreak = currentStreak + 1;
            } else if (diffInDays >= 2) {
                newStreak = 1;
            } else {
                newStreak = currentStreak;
            }
        }

        const updates = {
            streak: newStreak,
            lastCompletionDate: today,
        };

        await FB.updateUserData(userId, updates);
        await AsyncStorage.setItem('streak', newStreak.toString());
        await AsyncStorage.setItem('lastCompletionDate', today);

        try {
            UserListenerService.getInstance().updateStatsLocally({
                streak: newStreak,
                lastCompletionDate: today,
            });
        } catch { /* no-op */ }

        await AsyncStorage.removeItem(STREAK_CACHE_KEY);
        await AsyncStorage.removeItem(STREAK_CACHE_TIME_KEY);

        return {
            success: true,
            streak: newStreak,
            alreadyPlayedToday: false,
            increased: newStreak > currentStreak
        };

    } catch (error) {
        console.error('Error updating streak:', error);
        return { success: false, streak: 0 };
    }
};

export const checkStreakDecay = async () => {
    try {
        const userId = await FB.getCurrentUserId();

        const cachedStreak = await AsyncStorage.getItem(STREAK_CACHE_KEY);
        const cachedTime = await AsyncStorage.getItem(STREAK_CACHE_TIME_KEY);

        if (cachedStreak && cachedTime) {
            const age = Date.now() - parseInt(cachedTime);
            if (age < STREAK_CACHE_DURATION) {
                const cached = JSON.parse(cachedStreak);
                return cached;
            }
        }

        // OPTIMIZED: Priority order —
        //   L1: UserListenerService in-memory (zero reads, always fresh)
        //   L2: AsyncStorage cache (zero reads, slightly stale)
        //   L3: Firebase (fallback only, 3 reads)
        let lastCompletionDate = null;
        let currentStreak = 0;

        try {
            const { default: UserListenerService } = await import('./UserListenerService');
            const listenerData = UserListenerService.getInstance().getLastData();
            if (listenerData && Object.keys(listenerData).length > 0) {
                lastCompletionDate = listenerData.lastCompletionDate ?? null;
                currentStreak = listenerData.streak || 0;
            }
        } catch { /* fall through */ }

        // L2: AsyncStorage if listener cache was empty
        if (lastCompletionDate === null && currentStreak === 0) {
            try {
                const cachedUserRaw = await AsyncStorage.getItem("userData");
                if (cachedUserRaw) {
                    const cachedUser = JSON.parse(cachedUserRaw);
                    lastCompletionDate = cachedUser.lastCompletionDate;
                    currentStreak = cachedUser.streak || 0;
                }
            } catch { /* fall through to Firebase */ }
        }

        if (!lastCompletionDate) {
            try {
                lastCompletionDate = await AsyncStorage.getItem('lastCompletionDate');
            } catch { /* no-op */ }
        }

        // Only fetch from Firebase if no local cache available
        if (lastCompletionDate === null && currentStreak === 0) {
            const userData = await FB.getUserData(userId);
            if (!userData || Object.keys(userData).length === 0) {
                const result = { decayed: false, newStreak: 0 };
                await cacheStreakResult(result);
                return result;
            }
            lastCompletionDate = userData.lastCompletionDate;
            currentStreak = userData.streak || 0;
        }

        const today = getLocalDateString();

        if (lastCompletionDate && currentStreak > 0) {
            const diffInDays = getDaysDiff(lastCompletionDate, today);

            if (diffInDays >= 2) {
                await FB.updateUserData(userId, { streak: 0 });
                await AsyncStorage.setItem('streak', '0');

                const result = { decayed: true, newStreak: 0 };
                await cacheStreakResult(result);
                return result;
            }
        }

        const result = { decayed: false, newStreak: currentStreak };
        await cacheStreakResult(result);
        return result;

    } catch (error) {
        console.error('Error checking streak decay:', error);
        return { decayed: false, newStreak: 0 };
    }
};

const cacheStreakResult = async (result) => {
    try {
        await AsyncStorage.setItem(STREAK_CACHE_KEY, JSON.stringify(result));
        await AsyncStorage.setItem(STREAK_CACHE_TIME_KEY, Date.now().toString());
    } catch (error) {
        console.error('Error caching streak result:', error);
    }
};
