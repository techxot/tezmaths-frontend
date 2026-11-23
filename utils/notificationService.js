import { Platform, PermissionsAndroid } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ref, update, set } from "firebase/database";
import { database } from "../firebase/firebaseConfig";
import messaging from "@react-native-firebase/messaging";
import * as Notifications from "expo-notifications";

export const registerForPushNotificationsAsync = async (userId) => {
    try {
        console.log("[FCM] registration start for user:", userId);

        if (!userId) {
            console.warn("[FCM] userId missing");
            return null;
        }

        // ── Step 1: Create Android notification channel ──────────────────
        // IMPORTANT: Using versioned channel ID "default-v2" because Android
        // caches channel settings permanently. If "default" was ever created
        // with low importance, it can NEVER be changed. A new ID forces a
        // fresh channel with the correct HIGH importance.
        if (Platform.OS === "android") {
            // Clean up old channel (if it exists) — won't affect new one
            try {
                await Notifications.deleteNotificationChannelAsync("default");
            } catch (_) {
                // Channel may not exist — that's fine
            }

            await Notifications.setNotificationChannelAsync("default-v2", {
                name: "TezMaths Notifications",
                importance: Notifications.AndroidImportance.HIGH,
                sound: "default",
                enableVibrate: true,
                vibrationPattern: [0, 250, 250, 250],
                showBadge: true,
            });
            console.log("[FCM] Android channel 'default-v2' ready");
        }

        // ── Step 2: Request permission FIRST ─────────────────────────────
        if (Platform.OS === "android" && Platform.Version >= 33) {
            const status = await PermissionsAndroid.request(
                PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
            );
            console.log("[FCM] Android permission status:", status);
            if (status !== PermissionsAndroid.RESULTS.GRANTED) {
                console.warn("[FCM] POST_NOTIFICATIONS denied — aborting");
                return null;
            }
        }

        if (Platform.OS === "ios") {
            const authStatus = await messaging().requestPermission();
            console.log("[FCM] iOS auth status:", authStatus);
            const enabled =
                authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
                authStatus === messaging.AuthorizationStatus.PROVISIONAL;
            if (!enabled) {
                console.warn("[FCM] iOS permission denied");
                return null;
            }
        }

        // ── Step 3: Register device AFTER permission granted ─────────────
        try {
            await messaging().registerDeviceForRemoteMessages();
            console.log("[FCM] device registered for remote messages");
        } catch (regError) {
            console.warn("[FCM] registerDeviceForRemoteMessages failed:", regError?.message);
            // Continue anyway — some devices throw here but getToken() still works
        }

        // ── Step 4: Fetch token with exponential backoff ─────────────────
        let fcmToken = null;
        const retryDelays = [0, 2000, 5000]; // immediate, 2s, 5s
        for (let i = 0; i < retryDelays.length; i++) {
            if (i > 0) {
                console.warn(`[FCM] token null — retry ${i}/${retryDelays.length - 1} in ${retryDelays[i]}ms`);
                await new Promise((resolve) => setTimeout(resolve, retryDelays[i]));
            }
            try {
                fcmToken = await messaging().getToken();
            } catch (tokenError) {
                console.warn(`[FCM] getToken() threw on attempt ${i}:`, tokenError?.message);
            }
            if (fcmToken) break;
        }

        if (!fcmToken) {
            console.warn("[FCM] token still null after all retries — will retry on next app open");
            return null;
        }

        // ── Step 5: Check if token is already synced to avoid redundant writes/reads ──
        const CACHE_KEY = `fcmToken_synced_${userId}`;
        const cachedToken = await AsyncStorage.getItem(CACHE_KEY).catch(() => null);

        if (cachedToken === fcmToken) {
            return fcmToken;
        }

        // Token changed or first registration — save to RTDB
        await update(ref(database, `users/${userId}/profile`), {
            fcmToken,
            lastTokenUpdate: Date.now(),
            platform: Platform.OS,
        });

        // Also write to flat /fcmTokens/{userId} index for lightweight notification sends
        set(ref(database, `fcmTokens/${userId}`), fcmToken).catch(() => {});

        // Cache synced token in AsyncStorage
        await AsyncStorage.setItem(CACHE_KEY, fcmToken).catch(() => {});
        console.log("[FCM] New token saved successfully:", fcmToken.slice(0, 20));

        return fcmToken;
    } catch (error) {
        console.error("[FCM] Registration failed:", error?.message || error);
        return null;
    }
};

export const getRedirectRoute = (redirect) => {
    const routeMap = {
        homepage: '/user/home',
        battle: '/user/multiplayer-mode-selection',
        practice: '/user/practice-mode-selection',
        'study-wall': '/user/learn',
        videos: '/user/learn',
        leaderboard: '/user/leaderboard',
        profile: '/user/profile',
        shop: '/user/subscription',
    };
    return routeMap[redirect || ''] || '/user/home';
};

export const setupTokenRefreshListener = (userId) => {
    return messaging().onTokenRefresh(async (newToken) => {
        if (!userId) {
            console.warn("[FCM] Token refresh received but userId missing");
            return;
        }

        if (!newToken) {
            console.warn("[FCM] Token refresh received empty token");
            return;
        }

        try {
            await update(ref(database, `users/${userId}/profile`), {
                fcmToken: newToken,
                lastTokenUpdate: Date.now(),
                platform: Platform.OS,
            });

            // Also update flat /fcmTokens index
            set(ref(database, `fcmTokens/${userId}`), newToken).catch(() => {});

            // Cache synced token
            const CACHE_KEY = `fcmToken_synced_${userId}`;
            await AsyncStorage.setItem(CACHE_KEY, newToken).catch(() => {});

            console.log("[FCM] Token refreshed and saved:", userId);
        } catch (error) {
            console.error("[FCM] Token refresh save failed:", error?.message || error);
        }
    });
};
