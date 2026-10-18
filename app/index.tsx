// app/index.tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import "@react-native-google-signin/google-signin";
import { useRouter } from "expo-router";
import { onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { get, ref } from "firebase/database";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  StatusBar,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth, database } from "../firebase/firebaseConfig";

const welcomeImage = require("../assets/branding/png-logo.png");

// Helper: fetch with a timeout so RTDB never hangs forever
function getWithTimeout(path: string, ms = 8000): Promise<any> {
  return Promise.race([
    get(ref(database, path)),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Firebase read timeout")), ms)
    ),
  ]);
}

export default function WelcomeScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000; // 30 days
  const REG_CACHE_DURATION = 7 * 24 * 60 * 60 * 1000; // 7 days

  // ─── Safety net: if auth never resolves, show the welcome screen ────
  useEffect(() => {
    const absoluteTimeout = setTimeout(() => {
      setLoading(false);
    }, 8000); // 8s max — after this, always show welcome screen
    return () => clearTimeout(absoluteTimeout);
  }, []);

  const handleGuestMode = async () => {
    try {
      await signInAnonymously(auth);
      router.replace("/user/home");
    } catch (error) {
      console.error("Guest sign-in failed:", error);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      try {
        if (user) {
          // Anonymous users go straight to home — no profile check needed
          if (user.isAnonymous) {
            router.replace("/user/home");
            return;
          }

          const tokenResult = await user.getIdTokenResult();
          const isAdmin = tokenResult.claims.admin === true;

          if (isAdmin) {
            router.replace("/admin/dashboard");
            return;
          }

          const cachedRegStatus = await AsyncStorage.getItem("regStatus");
          const cachedRegTime = await AsyncStorage.getItem("regStatusTime");

          if (cachedRegStatus && cachedRegTime) {
            const cacheAge = Date.now() - parseInt(cachedRegTime);

            // If cache is fresh and user is registered, skip Firebase fetch
            if (cacheAge < REG_CACHE_DURATION && cachedRegStatus === "complete") {
              const lastLogin = await AsyncStorage.getItem("lastLogin");
              if (lastLogin) {
                const lastLoginDate = new Date(parseInt(lastLogin, 10));
                const now = new Date();
                if (now.getTime() - lastLoginDate.getTime() < SESSION_DURATION) {
                  router.replace("/user/home");
                  return;
                }
              }
              router.replace("/user/home");
              return;
            }
          }

          // Cache miss or expired — fetch from Firebase with timeout
          // Read isolated subfields ONLY — never download full profile with contacts/practiceProgress
          let username: string | undefined;
          let fullName: string | undefined;
          let phoneNumber: string | undefined;
          let email: string | undefined;
          let providerId: string | undefined;
          let isnewuser: boolean | undefined;
          let profileExists = false;

          try {
            const [userSnap, fullSnap, phoneSnap, emailSnap, provSnap, newSnap] = await Promise.all([
              getWithTimeout(`users/${user.uid}/profile/username`, 4000).catch(() => null),
              getWithTimeout(`users/${user.uid}/profile/fullName`, 4000).catch(() => null),
              getWithTimeout(`users/${user.uid}/profile/phoneNumber`, 4000).catch(() => null),
              getWithTimeout(`users/${user.uid}/profile/email`, 4000).catch(() => null),
              getWithTimeout(`users/${user.uid}/profile/providerId`, 4000).catch(() => null),
              getWithTimeout(`users/${user.uid}/profile/isnewuser`, 4000).catch(() => null),
            ]);

            username = userSnap?.val();
            fullName = fullSnap?.val();
            phoneNumber = phoneSnap?.val();
            email = emailSnap?.val();
            providerId = provSnap?.val();
            isnewuser = newSnap?.val();
            profileExists = !!(username || fullName || phoneNumber || email);

            if (isnewuser === undefined) {
              const metaSnap = await getWithTimeout(`users/${user.uid}/meta/isnewuser`, 3000).catch(() => null);
              if (metaSnap && metaSnap.exists()) isnewuser = metaSnap.val();
            }
          } catch (err) {
            console.error("Firebase read failed or timed out:", err);
            // Can't reach DB — send to home if we have any cached data, else show welcome
            const cachedAny = await AsyncStorage.getItem("regStatus");
            if (cachedAny === "complete") {
              router.replace("/user/home");
            }
            // else just fall through to show welcome screen
            return;
          }

          if (profileExists) {
            const isRegistrationComplete = !!(
              username &&
              fullName &&
              phoneNumber &&
              isnewuser !== true
            );

            // Cache the registration status
            if (isRegistrationComplete) {
              await AsyncStorage.setItem("regStatus", "complete");
              await AsyncStorage.setItem("regStatusTime", Date.now().toString());
            }

            if (isRegistrationComplete) {
              const lastLogin = await AsyncStorage.getItem("lastLogin");
              if (lastLogin) {
                const lastLoginDate = new Date(parseInt(lastLogin, 10));
                const now = new Date();
                if (now.getTime() - lastLoginDate.getTime() < SESSION_DURATION) {
                  router.replace("/user/home");
                  return;
                }
              }
              router.replace("/user/home");
            } else {
              // Registration incomplete
              router.replace({
                pathname: "/register",
                params: {
                  email: email || user.email || "",
                  isGoogleUser:
                    providerId === "google.com" ? "true" : "false",
                  displayName: fullName || user.displayName || "",
                  userId: user.uid,
                  isReturningUser: "true",
                },
              });
              return;
            }
          } else {
            // Profile subnode doesn't exist — check if user exists at all
            let userExists = false;
            try {
              const metaSnap = await getWithTimeout(`users/${user.uid}/meta`, 5000);
              userExists = metaSnap.exists();
            } catch { /* timeout */ }

            if (userExists) {
              // User exists but profile incomplete — send to register as returning user
              router.replace({
                pathname: "/register",
                params: {
                  email: user.email || "",
                  isGoogleUser:
                    user.providerData[0]?.providerId === "google.com"
                      ? "true"
                      : "false",
                  displayName: user.displayName || "",
                  userId: user.uid,
                  isReturningUser: "true",
                },
              });
            } else {
              // User truly doesn't exist in database
              router.replace({
                pathname: "/register",
                params: {
                  email: user.email || "",
                  isGoogleUser:
                    user.providerData[0]?.providerId === "google.com"
                      ? "true"
                      : "false",
                  displayName: user.displayName || "",
                  userId: user.uid,
                  isReturningUser: "false",
                },
              });
            }
            return;
          }
        }
      } catch (error) {
        console.error("Auth error:", error);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [router]);

  if (loading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#F97316" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
      <View style={styles.content}>
        <Image source={welcomeImage} style={styles.image} />

        <Text style={styles.title}>Hey! Welcome</Text>

        <Text style={styles.subtitle}>
          Challenge your mind with fun facts and tough questions.
        </Text>

        <TouchableOpacity
          style={styles.button}
          onPress={() => router.push("/signup")}
        >
          <Text style={styles.buttonText}>Get Started</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.ghostButton}
          onPress={handleGuestMode}
        >
          <Text style={styles.ghostButtonText}>Explore Free</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const { width, height } = Dimensions.get("window");

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#ffffff",
  },
  content: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  image: {
    width: width * 0.5,
    height: width * 0.5,
    resizeMode: "contain",
    marginBottom: height * 0.09,
  },
  title: {
    fontSize: 32,
    fontWeight: "600",
    textAlign: "center",
    marginBottom: 8,
    color: "#000000",
  },
  subtitle: {
    fontSize: 16,
    textAlign: "center",
    marginBottom: 48,
    paddingHorizontal: 32,
    lineHeight: 24,
    color: "#666666",
  },
  button: {
    backgroundColor: "#F05A2A",
    paddingVertical: 16,
    paddingHorizontal: 48,
    borderRadius: 18,
    width: "75%",
    alignItems: "center",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "600",
  },
  ghostButton: {
    marginTop: 12,
    paddingVertical: 16,
    paddingHorizontal: 48,
    borderRadius: 18,
    width: "75%",
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: "#F05A2A",
  },
  ghostButtonText: {
    color: "#F05A2A",
    fontSize: 18,
    fontWeight: "600",
  },
});
