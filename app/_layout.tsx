// app/_layout.tsx
import "./globals.css";

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Font from "expo-font";
import * as Linking from "expo-linking";
import { Slot } from "expo-router";
import * as SplashScreen from 'expo-splash-screen';
import { onAuthStateChanged } from "firebase/auth";
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Appearance, AppState, Image, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { auth } from "../firebase/firebaseConfig";
import { DataManager } from "../utils/DataManager";
import { persistNow as persistBandwidthStats, loadPersistedReport } from "../utils/bandwidthTracker";
import UserListenerService from "../utils/UserListenerService";
import { ReferralHandler } from "../utils/referralsHandler";
import {
  CURRENT_ANDROID_VERSION_CODE,
  CURRENT_VERSION,
  getVersionRules,
  isAndroidBuildOutdated,
  isVersionOutdated,
} from "../utils/versionCheck";
import { ThemeProvider } from "../contexts/ThemeContext";
import { GuestModeProvider } from "../utils/GuestModeContext";

// ── Re-apply theme on app resume + persist bandwidth stats on background ─
// The ThemeProvider handles re-applying the user's stored theme via its own
// AppState listener. This listener handles bandwidth stats and cache pruning.
AppState.addEventListener("change", (state) => {
  if (state === "background") {
    // Persist bandwidth tracking data when app goes to background
    persistBandwidthStats();
    // Also prune stale DataManager cache entries
    DataManager.pruneStaleEntries();
    // Detach the user profile/stats/progress listeners — an idle/backgrounded
    // app shouldn't pay for RTDB's full-resync-on-reconnect on every listener
    // each time the OS suspends and later resumes the socket.
    UserListenerService.getInstance().pause();
  } else if (state === "active") {
    // Foreground: cheap one-shot refresh, then re-attach live listeners.
    UserListenerService.getInstance().resume().catch(() => {});
  }
});

// Load persisted bandwidth report from previous session
loadPersistedReport().catch(() => {});

// Expose bandwidth report globally for debugging in production
// Access via: global.__getBandwidthReport() in the JS debugger
if (typeof global !== 'undefined') {
  (global as any).__getBandwidthReport = () => {
    const { getBandwidthReport } = require('../utils/bandwidthTracker');
    const report = getBandwidthReport();
    console.log('\n📊 BANDWIDTH REPORT');
    console.log(`Session: ${report.sessionDurationSec}s | Reads: ${report.totalReads} | Downloaded: ${report.totalKB}KB | Cache hits: ${report.totalCacheHits} (${report.cacheHitRate})`);
    console.log('\nPer Screen:');
    Object.entries(report.perScreen)
      .sort(([, a]: any, [, b]: any) => b.bytes - a.bytes)
      .forEach(([screen, data]: any) => {
        console.log(`  ${screen}: ${data.reads} reads, ${(data.bytes / 1024).toFixed(1)}KB, ${data.cacheHits} cache hits`);
      });
    console.log('\nTop paths:');
    report.topPaths.slice(0, 10).forEach((p: any, i: number) => {
      console.log(`  ${i + 1}. [${p.screen}] ${p.path} — ${p.calls} calls, ${(p.totalBytes / 1024).toFixed(1)}KB total, avg ${(p.avgBytes / 1024).toFixed(1)}KB`);
    });
    return report;
  };
}

const PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.tezmathsteam.tezmaths";

SplashScreen.preventAutoHideAsync().catch(() => { });

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const [updateRequired, setUpdateRequired] = useState(false);
  const [authKnown, setAuthKnown] = useState(false);
  // Stored theme preference for the loading/splash view (outside ThemeProvider)
  const [splashTheme, setSplashTheme] = useState<"light" | "dark">("light");
  // Ref mirror so the timeout callback can read current value without stale closure
  const authKnownRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    const boot = async () => {
      // Read stored theme preference early so the splash view can match
      try {
        const storedTheme = await AsyncStorage.getItem("themePreference");
        if (mounted && (storedTheme === "light" || storedTheme === "dark")) {
          setSplashTheme(storedTheme);
          Appearance.setColorScheme(storedTheme);
        }
      } catch (_) {
        // Default to light on read failure — already the initial state
      }

      try {

        await Promise.race([
          Font.loadAsync({
            "Poppins-Bold": require("../assets/fonts/Poppins-Bold.ttf"),
            "Poppins-Regular": require("../assets/fonts/Poppins-Regular.ttf"),
          }),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      } catch (_) {
      } finally {
        if (mounted) setReady(true);
      }

      try {
        const versionCheckWithTimeout = Promise.race([
          getVersionRules(),
          new Promise<{ minimumVersion: null; minimumAndroidVersionCode: null }>(
            (resolve) => setTimeout(() => resolve({ minimumVersion: null, minimumAndroidVersionCode: null }), 4000)
          ),
        ]);
        const { minimumVersion, minimumAndroidVersionCode } = await versionCheckWithTimeout;

        const semverOld =
          !!minimumVersion && isVersionOutdated(CURRENT_VERSION, minimumVersion);

        const buildOld =
          Platform.OS === "android" &&
          typeof minimumAndroidVersionCode === "number" &&
          isAndroidBuildOutdated(minimumAndroidVersionCode);

        const shouldForceUpdate = semverOld || buildOld;

        if (mounted) {
          setUpdateRequired(shouldForceUpdate);
        }

        console.log("[VersionCheck]", {
          currentVersion: CURRENT_VERSION,
          currentAndroidVersionCode: CURRENT_ANDROID_VERSION_CODE,
          minimumVersion,
          minimumAndroidVersionCode,
          semverOld,
          buildOld,
          shouldForceUpdate,
        });
      } catch (error) {
        console.log("[VersionCheck] failed, allowing app open:", error);
        if (mounted) {
          setUpdateRequired(false);
        }
      }

      try {
        const referralHandler = ReferralHandler.getInstance();
        const url = await Linking.getInitialURL();
        if (url) {
          referralHandler.handleDeepLink(url).catch(() => { });
        }
      } catch (_) { }
    };

    // Safety net: if onAuthStateChanged never fires (Firebase init hang on some
    // Android devices with battery optimisation or poor connectivity), unblock
    // the UI after 5 seconds so users are not stuck on a white screen forever.
    const authTimeoutId = setTimeout(() => {
      if (mounted && !authKnownRef.current) {
        console.warn("[Auth] onAuthStateChanged did not fire within 8s — unblocking UI (possible SDK 36 / battery optimization delay)");
        setAuthKnown(true);
      }
    }, 8000);

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      clearTimeout(authTimeoutId); // fired normally, cancel the fallback
      try {
        const previousUid = await AsyncStorage.getItem("lastLoggedInUid");

        if (previousUid && user && previousUid !== user.uid) {
          await AsyncStorage.multiRemove([
            "userData",
            "showStreakPopup",
            "totalPoints",
            "currentLevel",
            "highestLevelReached",
            "examData",
            "appData",
            "cachedQuizzes",
            "quizzesCacheTime",
            "subscriptionCache",
            "subscriptionCacheTime",
          ]);
          DataManager.setUserData(null);
          DataManager.setLeaderboardData([]);
        }

        if (user) {
          await AsyncStorage.setItem("lastLoggedInUid", user.uid);
          // Start the centralized user listener only for registered (non-anonymous) users
          // Anonymous/guest users have no Firebase user node — no listener needed
          if (!user.isAnonymous) {
            UserListenerService.getInstance().start(user.uid);
          }
        } else {
          // User signed out — detach the centralized user listener
          UserListenerService.getInstance().stop();
        }
      } catch (_) { }
      finally {
        if (mounted) {
          authKnownRef.current = true;
          setAuthKnown(true);
        }
        // Clean up disposable caches AFTER auth resolves — avoids SQLite contention
        // that could corrupt Firebase Auth's persisted token read
        try {
          const allKeys = await AsyncStorage.getAllKeys();
          const disposableKeys = allKeys.filter(k =>
            // NOTE: quizCache_level_* is intentionally NOT cleared here.
            // QuizCacheService manages its own 24hr TTL. Clearing it on every
            // app launch caused 9MB+ re-downloads per session (the #1 bandwidth issue).
            k.startsWith('battleState_') ||
            k.startsWith('roomData_') ||
            k.startsWith('playerData_') ||
            k.startsWith('userProgress_cache') ||
            k.startsWith('userProgress_cacheTime') ||
            k === 'preGeneratedQuestions' ||
            k === 'cachedQuizzes' ||
            k === 'quizzesCacheTime'
          );
          if (disposableKeys.length > 0) {
            await AsyncStorage.multiRemove(disposableKeys);
          }
          const blocked = JSON.parse(await AsyncStorage.getItem('blockedRooms') || '[]');
          if (blocked.length > 10) {
            await AsyncStorage.setItem('blockedRooms', JSON.stringify(blocked.slice(-10)));
          }
        } catch (_) { }
      }
    });

    const linkSub = Linking.addEventListener("url", ({ url }) => {
      ReferralHandler.getInstance().handleDeepLink(url).catch(() => { });
    });

    boot();

    return () => {
      mounted = false;
      clearTimeout(authTimeoutId);
      unsubscribeAuth();
      UserListenerService.getInstance().stop();
      linkSub?.remove();
    };
  }, []);

  // Explicitly hide native splash once JS is ready — fixes Android 16 endless load
  useEffect(() => {
    if (ready) {
      SplashScreen.hideAsync().catch(() => { });
    }
  }, [ready]);

  if (!ready || !authKnown) {
    const isDark = splashTheme === "dark";
    return (
      <View className={`flex-1 justify-center items-center px-4 ${isDark ? "bg-dark-bg" : "bg-white"}`}>
        <View className={`w-full max-w-sm ${isDark ? "bg-dark-bg" : "bg-white"}`}>
          <View className="p-6 flex flex-col items-center gap-5">
            <Image
              source={require("../assets/icons/lamp.png")}
              style={{ width: 80, height: 80 }}
            />
            <View className="flex flex-col items-center">
              <Text className="text-2xl font-black text-center text-primary leading-8">
                Best for Bank, SSC, Railway &
              </Text>
              <Text className={`text-2xl font-black text-center leading-8 ${isDark ? "text-gray-50" : "text-stone-900"}`}>
                All Competitive Exams
              </Text>
            </View>
            <ActivityIndicator
              size="small"
              color={isDark ? "#F9FAFB" : "#F05A2A"}
            />
          </View>
        </View>
      </View>
    );
  }

  if (updateRequired) {
    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <Text style={styles.emoji}>🚀</Text>
          <Text style={styles.title}>Update Required</Text>
          <Text style={styles.message}>
            Please update TezMaths to continue using the app.
          </Text>

          <View style={styles.versionBadge}>
            <Text style={styles.versionText}>
              Version: {CURRENT_VERSION}
              {Platform.OS === "android" ? ` (${CURRENT_ANDROID_VERSION_CODE})` : ""}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.button}
            onPress={() => Linking.openURL(PLAY_STORE_URL)}
            activeOpacity={0.85}
          >
            <Text style={styles.buttonText}>Update Now</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <GuestModeProvider>
      <ThemeProvider>
        <Slot />
      </ThemeProvider>
    </GuestModeProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    backgroundColor: "#fff",
    borderRadius: 24,
    padding: 32,
    alignItems: "center",
    width: "100%",
    maxWidth: 360,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 6,
    borderWidth: 1,
    borderColor: "#F3F4F6",
  },
  emoji: {
    fontSize: 56,
    marginBottom: 16,
  },
  title: {
    fontSize: 26,
    fontWeight: "900",
    color: "#111827",
    textAlign: "center",
    marginBottom: 12,
  },
  message: {
    fontSize: 14,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 22,
    marginBottom: 20,
  },
  versionBadge: {
    backgroundColor: "#FFF7ED",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 6,
    marginBottom: 28,
  },
  versionText: {
    fontSize: 12,
    color: "#F97316",
    fontWeight: "700",
  },
  button: {
    backgroundColor: "#F97316",
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 40,
    width: "100%",
    alignItems: "center",
  },
  buttonText: {
    color: "#fff",
    fontSize: 17,
    fontWeight: "900",
    letterSpacing: 0.5,
  },
});
