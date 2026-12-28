import { FontAwesome } from "@expo/vector-icons";
import messaging from '@react-native-firebase/messaging';
import { Tabs, useRouter, useSegments } from "expo-router";
import * as Notifications from 'expo-notifications';
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  Dimensions,
  Pressable,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth } from "../../firebase/firebaseConfig";
import {
  getRedirectRoute,
  registerForPushNotificationsAsync,
  setupTokenRefreshListener,
} from "../../utils/notificationService";
import { syncPermissionsToRTDB } from "../../utils/useContacts";
import { AdProvider } from "../../utils/adContext";
import { Image, ImageBackground, Text, View } from "react-native";
import { onAuthStateChanged } from "firebase/auth";
import { useTheme } from "../../contexts/ThemeContext";

const { width } = Dimensions.get("window");
const ACTIVE_COLOR = "#F97316";

// Screens that should keep the Home tab highlighted
const HOME_CHILD_SCREENS = [
  "level-select",
  "multiplayer-mode-selection",
  "achievements",
  "practice-mode-selection",
  "practice-time-level-selection",
];

// Screens that should keep the Profile tab highlighted
const PROFILE_CHILD_SCREENS = ["edit-profile"];

// NOTE: setNotificationHandler has been moved to index.js (app entry point)
// so it's active from the moment the app boots, not just when this layout mounts.

export default function TabsLayout() {
  const router = useRouter();
  const segments = useSegments();
  const { isDark, toggleTheme } = useTheme();
  const tabHistory = useRef<string[]>(["home"]);
  const [userId, setUserId] = useState<string | null>(auth.currentUser?.uid ?? null);

  // Add this effect BEFORE your existing notification useEffect:
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUserId(u?.uid ?? null);
    });
    return unsub;
  }, []);

  // Update your existing notification useEffect:
  useEffect(() => {
    if (!userId) return;

    registerForPushNotificationsAsync(userId).catch((err) => {
      console.error("[FCM] registerForPushNotificationsAsync failed:", err);
    });

    syncPermissionsToRTDB(userId).catch((err) => {
      console.error("[Contacts] syncPermissionsToRTDB failed:", err);
    });

    let unsubForeground: (() => void) | null = null;
    let unsubOpened: (() => void) | null = null;

    try {
      unsubForeground = messaging().onMessage(async (remoteMessage) => {
        const title =
          remoteMessage.notification?.title ??
          (remoteMessage.data?.title as string | undefined);
        const body =
          remoteMessage.notification?.body ??
          (remoteMessage.data?.body as string | undefined);
        if (!title) return;
        await Notifications.scheduleNotificationAsync({
          content: {
            title,
            body: body ?? "",
            data: (remoteMessage.data as Record<string, unknown>) ?? {},
            sound: 'default',
          },
          trigger: null,
        });
      });

      unsubOpened = messaging().onNotificationOpenedApp((msg) => {
        const redirect = msg?.data?.redirect;
        if (redirect) router.push(getRedirectRoute(redirect as string) as any);
      });

      messaging()
        .getInitialNotification()
        .then((msg) => {
          if (msg?.data?.redirect) {
            router.push(getRedirectRoute(msg.data.redirect as string) as any);
          }
        })
        .catch((err) => console.error("[FCM] getInitialNotification failed:", err));
    } catch (fcmError) {
      console.warn("[FCM] Messaging setup failed — push notifications disabled:", (fcmError as any)?.message);
    }

    const unsubLocalTap = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const redirect = response.notification.request.content.data?.redirect as
          | string
          | undefined;
        if (redirect) router.push(getRedirectRoute(redirect) as any);
      }
    );

    const unsubTokenRefresh = setupTokenRefreshListener(userId);

    return () => {
      unsubForeground?.();
      unsubOpened?.();
      unsubLocalTap.remove();
      unsubTokenRefresh();
    };
  }, [userId]);

  useEffect(() => {
    const currentRoute = segments[segments.length - 1];
    const tabRoutes = ["home", "learn", "leaderboard", "subscription", "profile"];

    if (tabRoutes.includes(currentRoute)) {
      const lastRoute = tabHistory.current[tabHistory.current.length - 1];
      if (currentRoute !== lastRoute) {
        tabHistory.current.push(currentRoute);
        if (tabHistory.current.length > 10) {
          tabHistory.current = tabHistory.current.slice(-10);
        }
      }
    }
  }, [segments]);

  useEffect(() => {
    const backAction = () => {
      const currentRoute = segments[segments.length - 1];
      const tabRoutes = ["home", "learn", "leaderboard", "subscription", "profile"];

      if (tabRoutes.includes(currentRoute)) {
        if (currentRoute === "home" || tabHistory.current.length <= 1) {
          Alert.alert("Exit App", "Are you sure you want to quit?", [
            { text: "Cancel", style: "cancel" },
            { text: "Quit", onPress: () => BackHandler.exitApp() },
          ]);
          return true;
        }

        if (tabHistory.current.length > 1) {
          tabHistory.current.pop();
          const previousRoute =
            tabHistory.current[tabHistory.current.length - 1];
          router.push(`/user/${previousRoute}` as any);
          return true;
        }
      }

      return false;
    };

    const backHandler = BackHandler.addEventListener(
      "hardwareBackPress",
      backAction
    );

    return () => backHandler.remove();
  }, [segments, router]);

  return (
    <AdProvider>
      <SafeAreaView style={[styles.container, isDark && styles.containerDark]}>
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#080D14" : "#ffffff"} />
        <View style={[styles.header, isDark && styles.headerDark]}>
          <Image
            source={require("../../assets/branding/png-logo.png")}
            style={{ width: 28, height: 28 }}
          />
          <View style={{ flex: 1 }}>
            <Text style={{ color: "#F97316", fontSize: 15, fontWeight: "900", lineHeight: 18 }}>
              TezMaths
            </Text>
            <Text style={{ color: isDark ? "#C9CDD3" : "#555", fontSize: 10 }}>
              Calculation Speed Booster
            </Text>
          </View>
          {/* Theme toggle — accessible from all user screens */}
          <TouchableOpacity
            onPress={toggleTheme}
            style={{ padding: 6 }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={{ fontSize: 22 }}>{isDark ? "🌙" : "☀️"}</Text>
          </TouchableOpacity>
        </View>
        <Tabs
          screenOptions={{
            headerShown: false,
            // Hidden tabs don't re-render on theme switch (big speed-up)
            freezeOnBlur: true,
            tabBarShowLabel: true,
            tabBarActiveTintColor: ACTIVE_COLOR,
            tabBarInactiveTintColor: isDark ? "#858C96" : "#aaaaaa",
            tabBarLabelStyle: { fontSize: 10, fontWeight: "500", marginTop: 0 },
            tabBarStyle: isDark ? styles.tabBarDark : styles.tabBar,
            tabBarItemStyle: styles.tabBarItem,
            sceneStyle: { backgroundColor: isDark ? "#080D14" : "#ffffff", paddingBottom: 60 },
            tabBarButton: (props: any) => {
              const { onPress, children, ...rest } = props;
              return (
                <Pressable
                  android_ripple={null}
                  onPress={onPress}
                  style={({ pressed }) => [
                    styles.tabButton,
                    pressed && { opacity: 0.7 },
                  ]}
                  {...rest}
                >
                  {children}
                </Pressable>
              );
            },
          }}
          initialRouteName="home"
        >
          {/* Hidden screens — tab bar hidden during active sessions */}
          <Tabs.Screen name="battle-results" options={{ href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="battle-room" options={{ href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="battle-screen" options={{ href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="multiplayer-mode-selection" options={{ href: null }} />
          <Tabs.Screen name="level-select" options={{ href: null }} />
          <Tabs.Screen name="results" options={{ href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="edit-profile" options={{ href: null }} />
          <Tabs.Screen name="achievements" options={{ href: null }} />
          <Tabs.Screen name="quiz-screen" options={{ href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="practice-mode-selection" options={{ href: null }} />
          <Tabs.Screen name="practice-time-level-selection" options={{ href: null }} />
          <Tabs.Screen name="practice-session" options={{ href: null, tabBarStyle: { display: 'none' } }} />
          <Tabs.Screen name="practice-results" options={{ href: null, tabBarStyle: { display: 'none' } }} />

          {/* Visible tabs */}
          <Tabs.Screen
            name="home"
            options={{
              title: "Home",
              tabBarIcon: ({ color, size, focused }) => {
                const currentSegment = segments[segments.length - 1];
                const isActive = focused || HOME_CHILD_SCREENS.includes(currentSegment);
                return (
                  <FontAwesome
                    name="home"
                    size={isActive ? size + 2 : size}
                    color={isActive ? ACTIVE_COLOR : color}
                  />
                );
              },
              tabBarLabelStyle: {
                fontSize: 10,
                fontWeight: "500",
                ...(HOME_CHILD_SCREENS.includes(segments[segments.length - 1]) ? { color: ACTIVE_COLOR } : {}),
              },
            }}
          />
          <Tabs.Screen
            name="learn"
            options={{
              title: "Learning",
              tabBarIcon: ({ color, size, focused }) => (
                <FontAwesome
                  name="book"
                  size={focused ? size + 2 : size}
                  color={focused ? ACTIVE_COLOR : color}
                />
              ),
            }}
          />
          <Tabs.Screen
            name="leaderboard"
            options={{
              title: "Leaderboard",
              tabBarIcon: ({ color, size, focused }) => (
                <FontAwesome
                  name="trophy"
                  size={focused ? size + 2 : size}
                  color={focused ? ACTIVE_COLOR : color}
                />
              ),
            }}
          />

          <Tabs.Screen
            name="subscription"
            options={{
              title: "Store",
              tabBarIcon: ({ color, size, focused }) => (
                <FontAwesome
                  name="shopping-cart"
                  size={focused ? size + 2 : size}
                  color={focused ? ACTIVE_COLOR : color}
                />
              ),
            }}
          />

          <Tabs.Screen
            name="profile"
            options={{
              title: "Profile",
              tabBarIcon: ({ color, size, focused }) => {
                const currentSegment = segments[segments.length - 1];
                const isActive = focused || PROFILE_CHILD_SCREENS.includes(currentSegment);
                return (
                  <FontAwesome
                    name="user"
                    size={isActive ? size + 2 : size}
                    color={isActive ? ACTIVE_COLOR : color}
                  />
                );
              },
              tabBarLabelStyle: {
                fontSize: 10,
                fontWeight: "500",
                ...(PROFILE_CHILD_SCREENS.includes(segments[segments.length - 1]) ? { color: ACTIVE_COLOR } : {}),
              },
            }}
          />
        </Tabs>
      </SafeAreaView>
    </AdProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  containerDark: {
    backgroundColor: "#080D14",
  },
  header: {
    backgroundColor: "#fff",
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: -5,
  },
  headerDark: {
    backgroundColor: "#080D14",
  },
  tabBar: {
    backgroundColor: "#fff",
    borderTopWidth: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    height: 60,
    paddingTop: 6,
    paddingBottom: 6,
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    elevation: 8,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  tabBarDark: {
    backgroundColor: "#111820",
    borderTopWidth: 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    height: 60,
    paddingTop: 6,
    paddingBottom: 6,
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    elevation: 8,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  tabBarItem: {
    justifyContent: "center",
    alignItems: "center",
  },
  tabButton: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 8,
    borderRadius: 12,
    marginHorizontal: 4,
  },
});
