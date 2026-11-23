import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import {
    sendPasswordResetEmail,
    signInWithEmailAndPassword,
} from "firebase/auth";
import { get, ref, set } from "firebase/database";
import React, { useCallback, useEffect, useState } from "react";
import {
    Alert,
    Image,
    Keyboard,
    SafeAreaView,
    ScrollView,
    StatusBar,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";
import { ReferralHandler } from "../../utils/referralsHandler";
import { useSimpleGoogleSignIn } from "../../utils/useGoogleSignIn";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEVEL_STORAGE_KEY = "highestLevelReached";

export default function LoginScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [focusField, setFocusField] = useState(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const { signInWithGoogle, isLoading, isReady } = useSimpleGoogleSignIn();

  useEffect(() => {
    const loadPendingReferralCode = async () => {
      try {
        const referralHandler = ReferralHandler.getInstance();
        const pendingCode = await referralHandler.getPendingReferralCode();

        if (pendingCode) {
          await AsyncStorage.setItem("loginReferralCode", pendingCode);
          await referralHandler.clearPendingReferralCode();
        }
      } catch (error) {
        console.error("Error loading pending referral code:", error);
      }
    };

    loadPendingReferralCode();
  }, []);

  useEffect(() => {
    const keyboardShowListener = Keyboard.addListener("keyboardDidShow", (e) =>
      setKeyboardHeight(e.endCoordinates.height)
    );
    const keyboardHideListener = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardHeight(0)
    );

    return () => {
      // router.push("/user/home")
      keyboardShowListener.remove();
      keyboardHideListener.remove();
    };
  }, []);

  const isValidEmail = useCallback(
    (email: string) => EMAIL_REGEX.test(email),
    []
  );

  const handleUserRedirect = useCallback(
    async (user, userData) => {
      if (userData?.isnewuser === true) {
        const loginReferralCode = await AsyncStorage.getItem(
          "loginReferralCode"
        );

        router.push({
          pathname: "/register",
          params: {
            email: user.email,
            userId: user.uid,
            isReturningUser: "true",
            referralCode: loginReferralCode || "",
          },
        });

        if (loginReferralCode) {
          await AsyncStorage.removeItem("loginReferralCode");
        }
        return;
      }

      // Read stats for highestCompletedLevelCompleted (lives in stats subnode)
      try {
        const statsSnap = await get(ref(database, `users/${user.uid}/stats`));
        if (statsSnap.exists()) {
          const statsData = statsSnap.val();
          if (statsData.highestCompletedLevelCompleted !== undefined) {
            await AsyncStorage.setItem(
              LEVEL_STORAGE_KEY,
              statsData.highestCompletedLevelCompleted.toString()
            );
          }
        }
      } catch (_) {}

      await AsyncStorage.setItem("lastLogin", Date.now().toString());
      router.replace("/user/home");
    },
    [router]
  );

  const handleLogin = useCallback(async () => {
    setErrorMessage("");

    if (!isValidEmail(email)) {
      setErrorMessage("Please enter a valid email address.");
      return;
    }
    if (!password) {
      setErrorMessage("Password cannot be empty.");
      return;
    }

    try {
      // Clear disposable caches AND stale Firebase auth state to prevent
      // "login failed" caused by corrupted auth persistence after app kill
      try {
        const allKeys = await AsyncStorage.getAllKeys();
        const disposableKeys = allKeys.filter(k =>
          // NOTE: quizCache_level_* NOT cleared — managed by QuizCacheService 24hr TTL
          k.startsWith('battleState_') ||
          k.startsWith('roomData_') ||
          k.startsWith('playerData_') ||
          k.startsWith('subscriptionCache_') ||
          k.startsWith('subscriptionCacheTime_') ||
          k.startsWith('userProgress_cache') ||
          k.startsWith('userProgress_cacheTime') ||
          k.startsWith('firebase:authUser:') ||
          k === 'preGeneratedQuestions' ||
          k === 'cachedQuizzes' ||
          k === 'quizzesCacheTime'
        );
        if (disposableKeys.length > 0) {
          await AsyncStorage.multiRemove(disposableKeys);
        }
      } catch (_) { }

      const userCredential = await signInWithEmailAndPassword(
        auth,
        email,
        password
      );
      const user = userCredential.user;

      const tokenResult = await user.getIdTokenResult();
      const isAdmin = tokenResult.claims.admin === true;

      if (isAdmin) {
        router.push("/admin/dashboard");
        return;
      }

      // Read isolated profile fields — avoids downloading contacts/practiceProgress
      const [uSnap, fSnap, pSnap, eSnap, isnewSnap] = await Promise.all([
        get(ref(database, `users/${user.uid}/profile/username`)),
        get(ref(database, `users/${user.uid}/profile/fullName`)),
        get(ref(database, `users/${user.uid}/profile/phoneNumber`)),
        get(ref(database, `users/${user.uid}/profile/email`)),
        get(ref(database, `users/${user.uid}/profile/isnewuser`)),
      ]);

      const profileExists = uSnap.exists() || fSnap.exists() || pSnap.exists();
      if (!profileExists) {
        // Also check if meta subnode exists (user might exist with different structure)
        const metaSnap = await get(ref(database, `users/${user.uid}/meta`));
        if (!metaSnap.exists()) {
          router.push({ pathname: "/register", params: { email } });
          return;
        }
        // User exists but profile subnode missing — treat as returning incomplete user
        router.push({
          pathname: "/register",
          params: { email: user.email, userId: user.uid, isReturningUser: "true" },
        });
        return;
      }

      let isnewuser: any = isnewSnap.exists() ? isnewSnap.val() : undefined;
      // Also read meta to check isnewuser (it lives in meta/ after node split)
      if (isnewuser === undefined) {
        const metaSnap = await get(ref(database, `users/${user.uid}/meta`));
        if (metaSnap.exists() && metaSnap.val().isnewuser === true) {
          isnewuser = true;
        }
      }
      const userData = {
        username: uSnap.val(),
        fullName: fSnap.val(),
        phoneNumber: pSnap.val(),
        email: eSnap.val() || user.email,
        isnewuser,
      };
      await handleUserRedirect(user, userData);
    } catch (error) {
      let errorMsg = "Login failed. Please check your credentials.";
      switch (error.code) {
        case "auth/user-not-found":
          errorMsg = "No account found with this email address.";
          break;
        case "auth/wrong-password":
          errorMsg = "Incorrect password. If you signed up with Google, use the Google button below.";
          break;
        case "auth/invalid-credential":
          errorMsg = "Invalid credentials. If you signed up with Google, please use the Google Sign-In button below.";
          break;
        case "auth/invalid-email":
          errorMsg = "Invalid email address.";
          break;
        case "auth/user-disabled":
          errorMsg = "Account disabled.";
          break;
        case "auth/too-many-requests":
          errorMsg = "Too many attempts. Try again later.";
          break;
      }
      setErrorMessage(errorMsg);
    }
  }, [email, password, isValidEmail, router, handleUserRedirect]);

  const handleForgotPassword = useCallback(async () => {
    if (!email || !isValidEmail(email)) {
      Alert.alert("Invalid Email", "Please enter a valid email address.");
      return;
    }

    try {
      setIsResettingPassword(true);
      setErrorMessage("");
      await sendPasswordResetEmail(auth, email);
      Alert.alert(
        "Password Reset Email Sent",
        `We've sent a password reset link to ${email}.`
      );
    } catch (error) {
      let errorMsg = "Failed to send password reset email.";
      switch (error.code) {
        case "auth/user-not-found":
          errorMsg = "No account found with this email.";
          break;
        case "auth/invalid-email":
          errorMsg = "Invalid email address.";
          break;
        case "auth/too-many-requests":
          errorMsg = "Too many requests. Try again later.";
          break;
      }
      setErrorMessage(errorMsg);
    } finally {
      setIsResettingPassword(false);
    }
  }, [email, isValidEmail]);

  const handleGoogleSignIn = useCallback(async () => {
    try {
      setErrorMessage("");
      const result = await signInWithGoogle();

      if (!result || !result.user) {
        setErrorMessage("Google sign-in failed.");
        return;
      }

      const { user, isNewUser } = result;
      // Read isolated profile fields — avoids downloading contacts/practiceProgress
      const [uSnap, fSnap, pSnap, eSnap, isnewSnap] = await Promise.all([
        get(ref(database, `users/${user.uid}/profile/username`)),
        get(ref(database, `users/${user.uid}/profile/fullName`)),
        get(ref(database, `users/${user.uid}/profile/phoneNumber`)),
        get(ref(database, `users/${user.uid}/profile/email`)),
        get(ref(database, `users/${user.uid}/profile/isnewuser`)),
      ]);
      const gProfileExists = uSnap.exists() || fSnap.exists() || pSnap.exists() || eSnap.exists();

      if (gProfileExists) {
        const gUsername = uSnap.val();
        const gFullName = fSnap.val();
        const gPhone = pSnap.val();
        const gEmail = eSnap.val() || user.email;
        // Also check meta/ for isnewuser flag (lives there after node split)
        let isnewuser: any = isnewSnap.exists() ? isnewSnap.val() : undefined;
        if (isnewuser === undefined) {
          const metaSnap = await get(ref(database, `users/${user.uid}/meta`));
          if (metaSnap.exists()) isnewuser = metaSnap.val().isnewuser;
        }
        const isRegistrationComplete = !!(gUsername && gFullName && gPhone && isnewuser !== true);

        if (isRegistrationComplete) {
          // Registration complete - go to home
          await AsyncStorage.setItem("lastLogin", Date.now().toString());
          await handleUserRedirect(user, { username: gUsername, fullName: gFullName, phoneNumber: gPhone, email: gEmail, isnewuser });
        } else {
          // Registration incomplete - complete it
          router.replace({
            pathname: "/register",
            params: {
              email: gEmail,
              isGoogleUser: "true",
              displayName: gFullName || user.displayName,
              userId: user.uid,
              isReturningUser: "true",
            },
          });
        }
      } else {
        // New user - create partial profile and redirect to complete registration

        const partialUserData = {
          email: user.email,
          photoURL: user.photoURL || "",
          providerId: "google.com",
          createdAt: new Date().toISOString(),
          isnewuser: true, // Mark as incomplete registration
          fullName: user.displayName || "", // Pre-fill if available
          // username and phoneNumber will be completed in registration
        };

        await set(ref(database, `users/${user.uid}/profile`), partialUserData);
        await set(ref(database, `users/${user.uid}/meta`), { isnewuser: true });

        router.replace({
          pathname: "/register",
          params: {
            email: user.email,
            isGoogleUser: "true",
            displayName: user.displayName || "",
            userId: user.uid,
            isReturningUser: "false",
          },
        });
      }
    } catch (error) {
      console.error("Google sign-in error:", error);
      setErrorMessage(error?.message || "Google sign-in failed.");
    }
  }, [signInWithGoogle, router, handleUserRedirect]);

  const navigateToSignup = useCallback(() => router.push("/signup"), [router]);

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-dark-bg">
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingBottom: keyboardHeight > 0 ? keyboardHeight : 30,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#1A1A2E" : "#ffffff"} />
        <Text className="text-4xl text-black dark:text-gray-50 font-black text-center mb-10 font-['Poppins-Bold']">
          Login to Your Account
        </Text>

        <TextInput
          className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base dark:border-dark-border ${
            focusField === "email" ? "border-2 border-primary" : ""
          }`}
          onFocus={() => setFocusField("email")}
          onBlur={() => setFocusField(null)}
          placeholder="Email"
          placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
          onChangeText={setEmail}
          value={email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
        />

        <TextInput
          className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base dark:border-dark-border ${
            focusField === "password" ? "border-2 border-primary" : ""
          }`}
          onFocus={() => setFocusField("password")}
          onBlur={() => setFocusField(null)}
          placeholder="Password"
          placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
          onChangeText={setPassword}
          value={password}
          secureTextEntry
          returnKeyType="done"
          onSubmitEditing={handleLogin}
        />

        {errorMessage && (
          <Text className="text-red-500 text-sm text-center mb-2">
            {errorMessage}
          </Text>
        )}

        <TouchableOpacity
          className="bg-primary py-3 px-20 rounded-2xl mt-5 mb-4"
          onPress={handleLogin}
        >
          <Text className="text-white text-xl font-bold text-center">
            Log in
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="mb-8"
          onPress={handleForgotPassword}
          disabled={isResettingPassword}
        >
          <Text
            className={`text-base text-center ${
              isResettingPassword ? "text-text-muted dark:text-dark-text-muted" : "text-primary"
            }`}
          >
            {isResettingPassword
              ? "Sending Reset Email..."
              : "Forgot Password?"}
          </Text>
        </TouchableOpacity>

        <View className="flex-row mb-5 items-center">
          <Text className="text-black dark:text-gray-50 text-base font-bold">
            Don't have an account?
          </Text>
          <TouchableOpacity onPress={navigateToSignup}>
            <Text className="text-primary text-base font-bold"> Sign Up</Text>
          </TouchableOpacity>
        </View>

        <Text className="text-black dark:text-gray-300 text-sm font-black mb-4 text-center">
          OR
        </Text>

        <TouchableOpacity
          className="bg-white dark:bg-dark-surface border border-black dark:border-dark-border py-2 px-8 rounded-full"
          style={{ opacity: !isReady || isLoading ? 0.5 : 1 }}
          onPress={handleGoogleSignIn}
          disabled={!isReady || isLoading}
        >
          <View className="flex-row items-center gap-2">
            <Image
              source={require("../../assets/icons/google.png")}
              style={{ width: 18, height: 18 }}
            />
            <Text className="text-black dark:text-gray-50 text-lg font-bold">
              {isLoading ? "Signing in..." : "Sign in with Google"}
            </Text>
          </View>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
