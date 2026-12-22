import { FontAwesome } from "@expo/vector-icons";
import { Tabs, useRouter, useSegments } from "expo-router";
import { onAuthStateChanged, signOut, User } from "firebase/auth";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ImageBackground,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";
import ThemeToggle from "../../components/ThemeToggle";
import UserListenerService from "../../utils/UserListenerService";

const ACTIVE_COLOR = "#F97316";

const ADMIN_TAB_ROUTES = [
  "dashboard",
  "user-management",
  "question-management",
  "video-management",
  "referral-points",
  "practice-management",
  "study-wall-management",
  "notification-management",
  "ads-subscription-management",
  "general-settings",
  "user-contacts",
];

export default function AdminTabsLayout() {
  const router = useRouter();
  const segments = useSegments();
  const { isDark } = useTheme();
  const tabHistory = useRef<string[]>(["dashboard"]);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authChecked, setAuthChecked] = useState(false);
  const adminVerifiedUid = useRef<string | null>(null);

  useEffect(() => {
    const currentRoute = segments[segments.length - 1];

    if (typeof currentRoute === "string" && ADMIN_TAB_ROUTES.includes(currentRoute)) {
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

      if (typeof currentRoute === "string" && ADMIN_TAB_ROUTES.includes(currentRoute)) {
        if (currentRoute === "dashboard" || tabHistory.current.length <= 1) {
          Alert.alert(
            "Exit Admin Panel",
            "Are you sure you want to quit the admin panel?",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Logout", onPress: handleLogout },
              { text: "Quit", onPress: () => BackHandler.exitApp() },
            ]
          );
          return true;
        }

        if (tabHistory.current.length > 1) {
          tabHistory.current.pop();
          const previousRoute = tabHistory.current[tabHistory.current.length - 1];
          router.push(`/admin/${previousRoute}` as any);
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
  }, [segments, router, currentUser]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setCurrentUser(user);
        // Only check admin status on first load or if user changed
        if (adminVerifiedUid.current !== user.uid) {
          await checkAdminStatus(user);
          adminVerifiedUid.current = user.uid;
        }
      } else {
        setCurrentUser(null);
        setIsAdmin(false);
        setLoading(false);
        adminVerifiedUid.current = null;
        router.replace("/login");
      }

      setAuthChecked(true);
    });

    return () => unsubscribe();
  }, [router]);

  const checkAdminStatus = async (user: User) => {
    try {
      setLoading(true);

      const tokenResult = await user.getIdTokenResult(true);
      const adminStatus = tokenResult.claims.admin === true;

      setIsAdmin(adminStatus);

      if (!adminStatus) {
        Alert.alert(
          "Access Denied",
          "Admin privileges required to access this area. Please contact administrator to grant admin access.",
          [{ text: "OK" }]
        );
      }
    } catch (error) {
      setIsAdmin(false);
      Alert.alert(
        "Authentication Error",
        "Failed to verify admin status. Please try logging in again.",
        [
          { text: "Retry", onPress: () => checkAdminStatus(user) },
          { text: "Logout", onPress: handleLogout },
        ]
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      UserListenerService.getInstance().stop();
      await signOut(auth);
      router.replace("/login");
    } catch (error) {
      Alert.alert("Error", "Failed to logout. Please try again.");
    }
  };

  const handleLogoutConfirm = () => {
    Alert.alert("Logout", "Are you sure you want to logout?", [
      { text: "Cancel", style: "cancel" },
      { text: "Logout", style: "destructive", onPress: handleLogout },
    ]);
  };

  if (loading && !authChecked) {
    return (
      <SafeAreaView style={[styles.stateContainer, isDark && styles.stateContainerDark]}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ACTIVE_COLOR} />
        </View>
      </SafeAreaView>
    );
  }

  if (loading && currentUser) {
    return (
      <SafeAreaView style={[styles.stateContainer, isDark && styles.stateContainerDark]}>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ACTIVE_COLOR} />
          <Text style={[styles.infoText, isDark && styles.infoTextDark]}>Verifying admin access...</Text>
          <Text style={[styles.subInfoText, isDark && styles.subInfoTextDark]}>Logged in as: {currentUser.email}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!currentUser) {
    return (
      <SafeAreaView style={[styles.stateContainer, isDark && styles.stateContainerDark]}>
        <View style={styles.centerBoxPad}>
          <Text style={styles.errorTitle}>Authentication Required</Text>
          <Text style={[styles.infoTextCenter, isDark && styles.infoTextDark]}>
            Please log in to access the admin panel.
          </Text>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => router.replace("/login")}
          >
            <Text style={styles.primaryButtonText}>Go to Login</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!isAdmin) {
    return (
      <SafeAreaView style={[styles.stateContainer, isDark && styles.stateContainerDark]}>
        <View style={styles.centerBoxPad}>
          <Text style={styles.errorTitle}>Access Denied</Text>
          <Text style={[styles.infoTextCenter, isDark && styles.infoTextDark]}>
            You need admin privileges to access this area.
          </Text>
          <Text style={[styles.subInfoTextCenter, isDark && styles.subInfoTextDark]}>
            Logged in as: {currentUser.email}
          </Text>

          <View style={styles.row}>
            <TouchableOpacity style={styles.secondaryButton} onPress={handleLogout}>
              <Text style={styles.secondaryButtonText}>Logout</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => checkAdminStatus(currentUser)}
            >
              <Text style={styles.primaryButtonText}>Retry</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safeArea, isDark && styles.safeAreaDark]} edges={["top", "bottom"]}>
      <StatusBar barStyle="light-content" backgroundColor="#F97316" />
      <Tabs
        screenOptions={{
          header: () => (
            <ImageBackground
              source={require("../../assets/gradient.jpg")}
              style={styles.adminHeader}
              imageStyle={styles.adminHeaderImage}
            >
              <View style={styles.adminHeaderInner}>
                <TouchableOpacity onPress={() => router.replace("/admin/dashboard")}>
                  <Text style={styles.adminHeaderTitle}>Admin Panel</Text>
                </TouchableOpacity>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <ThemeToggle compact />
                  <TouchableOpacity onPress={handleLogoutConfirm}>
                    <View style={styles.logoutChip}>
                      <Text style={styles.logoutChipText}>Logout</Text>
                    </View>
                  </TouchableOpacity>
                </View>
              </View>
            </ImageBackground>
          ),
          sceneStyle: isDark ? styles.sceneDark : styles.scene,
          // Hidden tabs don't re-render on theme switch (big speed-up)
          freezeOnBlur: true,
          tabBarShowLabel: true,
          tabBarActiveTintColor: ACTIVE_COLOR,
          tabBarInactiveTintColor: isDark ? "#9CA3AF" : "#6B7280",
          tabBarStyle: isDark ? styles.tabBarDark : styles.tabBar,
          tabBarItemStyle: styles.tabBarItem,
          tabBarLabelStyle: styles.tabBarLabel,
          tabBarButton: (props: any) => {
            const { onPress, children, ...rest } = props;

            return (
              <Pressable
                android_ripple={{ color: "#F97316" }}
                onPress={onPress}
                style={styles.tabButton}
                {...rest}
              >
                {children}
              </Pressable>
            );
          },
        }}
        initialRouteName="dashboard"
      >
        <Tabs.Screen
          name="dashboard"
          options={{
            title: "Home",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="home"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="user-management"
          options={{
            title: "Users",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="users"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="question-management"
          options={{
            title: "Quiz",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="question-circle"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="practice-management"
          options={{
            href: null,
            title: "Practice",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="crosshairs"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="study-wall-management"
          options={{
            href: null,
            title: "Study",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="book"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="video-management"
          options={{
            title: "Videos",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="video-camera"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="notification-management"
          options={{
            title: "Notify",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="bell"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="ads-subscription-management"
          options={{
            href: null,
            title: "Ads/Sub",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="dollar"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="general-settings"
          options={{
            href: null,
            title: "Settings",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="cog"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="referral-points"
          options={{
            href: null,
            title: "Referral",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="star"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="user-contacts"
          options={{
            href: null,
            title: "Contacts",
            tabBarIcon: ({ color, focused }) => (
              <FontAwesome
                name="address-book"
                size={focused ? 20 : 18}
                color={focused ? ACTIVE_COLOR : color}
              />
            ),
          }}
        />
      </Tabs>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  safeAreaDark: {
    backgroundColor: "#1A1A2E",
  },
  scene: {
    backgroundColor: "#F2F2F2",
  },
  sceneDark: {
    backgroundColor: "#1A1A2E",
  },
  stateContainer: {
    flex: 1,
    backgroundColor: "#F2F2F2",
  },
  stateContainerDark: {
    backgroundColor: "#1A1A2E",
  },
  centerBox: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  centerBoxPad: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  row: {
    flexDirection: "row",
    gap: 12,
    marginTop: 8,
  },
  infoText: {
    color: "#4B5563",
    marginTop: 16,
  },
  infoTextDark: {
    color: "#D1D5DB",
  },
  subInfoText: {
    color: "#6B7280",
    marginTop: 8,
    fontSize: 13,
  },
  subInfoTextDark: {
    color: "#9CA3AF",
  },
  infoTextCenter: {
    color: "#4B5563",
    textAlign: "center",
    marginBottom: 24,
  },
  subInfoTextCenter: {
    color: "#6B7280",
    textAlign: "center",
    marginBottom: 24,
    fontSize: 13,
  },
  errorTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: "#DC2626",
    marginBottom: 16,
  },
  primaryButton: {
    backgroundColor: "#F97316",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
  },
  primaryButtonText: {
    color: "#fff",
    fontWeight: "700",
  },
  secondaryButton: {
    backgroundColor: "#4B5563",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
  },
  secondaryButtonText: {
    color: "#fff",
    fontWeight: "700",
  },
  adminHeader: {
    overflow: "hidden",
    backgroundColor: "#F97316",
  },
  adminHeaderImage: {
    resizeMode: "cover",
  },
  adminHeaderInner: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  adminHeaderTitle: {
    color: "#fff",
    fontSize: 30,
    fontWeight: "900",
  },
  logoutChip: {
    backgroundColor: "#DC2626",
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 10,
  },
  logoutChipText: {
    color: "#fff",
    fontWeight: "700",
  },
  tabBar: {
    backgroundColor: "#fff",
    borderTopWidth: 1,
    borderTopColor: "#e0e0e0",
    height: 65,
    paddingTop: 5,
    paddingBottom: 5,
  },
  tabBarDark: {
    backgroundColor: "#25253A",
    borderTopWidth: 1,
    borderTopColor: "#374151",
    height: 65,
    paddingTop: 5,
    paddingBottom: 5,
  },
  tabBarItem: {
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 2,
  },
  tabBarLabel: {
    fontSize: 10,
    fontWeight: "600",
    marginTop: -2,
  },
  tabButton: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 8,
    marginHorizontal: 2,
  },
});
