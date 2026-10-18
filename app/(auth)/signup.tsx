import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { createUserWithEmailAndPassword, EmailAuthProvider, GoogleAuthProvider, linkWithCredential } from "firebase/auth";
import { get, ref, set } from "firebase/database";
import React, { useCallback, useEffect, useState } from "react";
import {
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
const MIN_PASSWORD_LENGTH = 6;
const LEVEL_STORAGE_KEY = "highestLevelReached";

export default function SignUpScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [focusField, setFocusField] = useState(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const { signInWithGoogle, isLoading, error, isReady } =
    useSimpleGoogleSignIn();

  useEffect(() => {
    const loadPendingReferralCode = async () => {
      try {
        const referralHandler = ReferralHandler.getInstance();
        const pendingCode = await referralHandler.getPendingReferralCode();

        if (pendingCode) {
          // Store it temporarily for the registration step
          await AsyncStorage.setItem("signupReferralCode", pendingCode);
          // Clear the pending code
          await referralHandler.clearPendingReferralCode();
        }
      } catch (error) {
        console.error("Error loading pending referral code:", error);
      }
    };

    loadPendingReferralCode();
  }, []);

  useEffect(() => {
    const keyboardShowListener = Keyboard.addListener(
      "keyboardDidShow",
      (e) => {
        setKeyboardHeight(e.endCoordinates.height);
      }
    );
    const keyboardHideListener = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
    });

    return () => {
      keyboardShowListener?.remove();
      keyboardHideListener?.remove();
    };
  }, []);

  function getFriendlyErrorMessage(error) {
    // Handle SQLITE_FULL / storage full errors
    const errorStr = (error?.message || error?.toString() || "").toLowerCase();
    if (errorStr.includes("sqlite_full") || errorStr.includes("disk is full") || errorStr.includes("code 13")) {
      return "Your device storage is full. Please free up some space (delete unused apps, photos, or files) and try again.";
    }

    const errorMap = {
      "auth/email-already-in-use": "Email already in use.",
      "auth/invalid-email": "Invalid email address.",
      "auth/weak-password": "Password is too weak.",
      "auth/network-request-failed": "Network error. Please try again.",
      "auth/operation-not-allowed": "Sign-up not allowed. Contact support.",
      "auth/too-many-requests": "Too many requests. Please try later.",
      "auth/user-not-found": "No account found with this email.",
      "auth/wrong-password": "Incorrect password. If you signed up with Google, use the Google button below.",
      "auth/invalid-credential": "Invalid credentials. If you signed up with Google, please use the Google Sign-In button below.",
    };
    if (error.code && errorMap[error.code]) {
      return errorMap[error.code];
    }
    return error.message || "An error occurred. Please try again.";
  }

  const handleUserRedirect = useCallback(
    async (user, userData) => {
      if (userData.isnewuser === true) {
        router.push("/register");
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

      const now = new Date().getTime().toString();
      await AsyncStorage.setItem("lastLogin", now);
      router.push("/user/home");
    },
    [router]
  );

  const handleGoogleSignIn = useCallback(async () => {
    try {
      setErrorMessage("");
      const result = await signInWithGoogle();

      if (!result || !result.user) {
        setErrorMessage("Google sign-in failed.");
        return;
      }

      // If current user is anonymous (guest), link the Google credential
      if (auth.currentUser?.isAnonymous && result.credential) {
        try {
          const googleCredential = GoogleAuthProvider.credential(
            result.credential.idToken,
            result.credential.accessToken
          );
          await linkWithCredential(auth.currentUser, googleCredential);
        } catch (linkError: any) {
          // If linking fails (email already in use), proceed with the normal sign-in flow
          if (linkError?.code === 'auth/email-already-in-use') {
            setErrorMessage("This Google account is already registered. Please log in instead.");
            return;
          }
          // For other errors, continue with normal sign-in flow
        }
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

      // Check for referral code
      const signupReferralCode = await AsyncStorage.getItem(
        "signupReferralCode"
      );

      const profileExists = uSnap.exists() || fSnap.exists() || pSnap.exists() || eSnap.exists();
      if (profileExists) {
        const gUsername = uSnap.val();
        const gFullName = fSnap.val();
        const gPhone = pSnap.val();
        const gEmail = eSnap.val() || user.email;
        const gIsnewuser = isnewSnap.exists() ? isnewSnap.val() : undefined;

        const isRegistrationComplete = !!(gUsername && gFullName && gPhone && gIsnewuser !== true);

        if (isRegistrationComplete) {
          await AsyncStorage.setItem("lastLogin", Date.now().toString());
          await handleUserRedirect(user, { username: gUsername, fullName: gFullName, phoneNumber: gPhone, email: gEmail, isnewuser: gIsnewuser });
        } else {
          router.replace({
            pathname: "/register",
            params: {
              email: gEmail,
              isGoogleUser: "true",
              displayName: gFullName || user.displayName,
              userId: user.uid,
              isReturningUser: "true",
              referralCode: signupReferralCode || "", // Pass referral code
            },
          });
        }
      } else {
        const userRef = ref(database, `users/${user.uid}/profile`);
        const partialUserData = {
          email: user.email,
          photoURL: user.photoURL || "",
          providerId: "google.com",
          createdAt: new Date().toISOString(),
          isnewuser: true,
          fullName: user.displayName || "",
        };

        await set(userRef, partialUserData);
        await set(ref(database, `users/${user.uid}/meta`), { isnewuser: true });

        router.replace({
          pathname: "/register",
          params: {
            email: user.email,
            isGoogleUser: "true",
            displayName: user.displayName || "",
            userId: user.uid,
            isReturningUser: "false",
            referralCode: signupReferralCode || "", // Pass referral code
          },
        });
      }

      // Clean up referral code
      if (signupReferralCode) {
        await AsyncStorage.removeItem("signupReferralCode");
      }
    } catch (error) {
      console.error("Google sign-in error:", error);
      setErrorMessage(error?.message || "Google sign-in failed.");
    }
  }, [signInWithGoogle, router, handleUserRedirect]);

  const isValidEmail = useCallback(
    (email: string) => EMAIL_REGEX.test(email),
    []
  );

  const validateForm = useCallback(() => {
    if (!isValidEmail(email)) {
      setErrorMessage("Please enter a valid email address.");
      return false;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage("Password must be at least 6 characters.");
      return false;
    }
    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return false;
    }
    return true;
  }, [email, password, confirmPassword, isValidEmail]);

  const handleSignUp = useCallback(async () => {
    setErrorMessage("");

    if (!validateForm()) {
      return;
    }

    try {
      // Clear expired caches to free storage space before auth (prevents SQLITE_FULL)
      try {
        const allKeys = await AsyncStorage.getAllKeys();
        const expiredKeys = allKeys.filter(k =>
          // NOTE: quizCache_level_* NOT cleared — managed by QuizCacheService 24hr TTL
          k.startsWith('battleState_') || k.startsWith('roomData_')
        );
        if (expiredKeys.length > 0) {
          await AsyncStorage.multiRemove(expiredKeys);
        }
      } catch (_) { }

      const isAnonymous = auth.currentUser?.isAnonymous === true;

      let userCredential;
      if (isAnonymous) {
        // Guest → link anonymous account with email/password (preserves uid)
        const credential = EmailAuthProvider.credential(email, password);
        userCredential = await linkWithCredential(auth.currentUser!, credential);
      } else {
        userCredential = await createUserWithEmailAndPassword(auth, email, password);
      }
      const user = userCredential.user;

      setErrorMessage("");

      if (user) {
        // Check for referral code from signup flow
        const signupReferralCode = await AsyncStorage.getItem(
          "signupReferralCode"
        );

        router.push({
          pathname: "/register",
          params: {
            email: email,
            userId: user.uid,
            referralCode: signupReferralCode || "", // Pass referral code if available
          },
        });

        // Clean up the referral code
        if (signupReferralCode) {
          await AsyncStorage.removeItem("signupReferralCode");
        }
      } else {
        throw new Error("User creation failed");
      }
    } catch (error: any) {
      // Special case: guest tried to link with an email already in use
      if (error?.code === 'auth/email-already-in-use' && auth.currentUser?.isAnonymous) {
        setErrorMessage("This email is already registered. Please log in instead.");
      } else {
        setErrorMessage(getFriendlyErrorMessage(error));
      }
    }
  }, [email, password, validateForm, router]);

  const navigateToLogin = useCallback(() => router.push("/login"), [router]);

  // Combine error messages from the hook and local state
  const displayError = errorMessage || error;

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-dark-bg">
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingVertical: 40,
          paddingBottom: keyboardHeight > 0 ? keyboardHeight - 30 : 30,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#1A1A2E" : "#ffffff"} />
        <Text className="text-4xl text-black dark:text-gray-50 font-black text-center mb-10 font-['Poppins-Bold']">
          Create Your Account
        </Text>

        <TextInput
          className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${
            focusField === "email" ? "border-2 border-primary" : ""
          }`}
          placeholder="Email"
          placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
          onChangeText={setEmail}
          value={email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="next"
          onFocus={() => setFocusField("email")}
          onBlur={() => setFocusField(null)}
          blurOnSubmit={false}
        />

        <TextInput
          className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${
            focusField === "password" ? "border-2 border-primary" : ""
          }`}
          placeholder="Password"
          placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
          onChangeText={setPassword}
          value={password}
          secureTextEntry
          returnKeyType="next"
          onFocus={() => setFocusField("password")}
          onBlur={() => setFocusField(null)}
          blurOnSubmit={false}
        />

        <TextInput
          className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${
            focusField === "confirmPassword" ? "border-2 border-primary" : ""
          }`}
          placeholder="Confirm Password"
          placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
          onChangeText={setConfirmPassword}
          value={confirmPassword}
          secureTextEntry
          returnKeyType="done"
          onSubmitEditing={handleSignUp}
          onFocus={() => setFocusField("confirmPassword")}
          onBlur={() => setFocusField(null)}
        />

        {displayError ? (
          <Text className="text-red-500 text-sm text-center font-['Poppins-Regular'] mb-2">
            {displayError}
          </Text>
        ) : null}

        <TouchableOpacity
          className="bg-primary py-3 px-20 rounded-2xl items-center justify-center mt-5 mb-4"
          onPress={handleSignUp}
          activeOpacity={0.8}
        >
          <Text className="text-white text-xl font-bold font-['Poppins-SemiBold'] text-center">
            Sign Up
          </Text>
        </TouchableOpacity>

        <View className="flex-row mb-8 items-center">
          <Text className="text-black dark:text-gray-50 text-base font-bold font-['Poppins-Regular']">
            Already have an account?
          </Text>
          <TouchableOpacity onPress={navigateToLogin} activeOpacity={0.7}>
            <Text className="text-primary text-base font-['Poppins-SemiBold'] font-bold">
              {" "}
              Log In
            </Text>
          </TouchableOpacity>
        </View>

        <Text className="text-black dark:text-gray-300 text-sm font-black font-['Poppins-Regular'] mb-4 text-center">
          OR
        </Text>

        <TouchableOpacity
          className="bg-white dark:bg-dark-surface border border-black dark:border-dark-border py-2 px-8 rounded-full items-center justify-center"
          style={{
            opacity: !isReady || isLoading ? 0.5 : 1,
          }}
          activeOpacity={0.8}
          onPress={handleGoogleSignIn}
          disabled={!isReady || isLoading}
        >
          <View className="flex flex-row items-center gap-2">
            <Image
              source={require("../../assets/icons/google.png")}
              style={{ width: 18, height: 18 }}
            />
            <Text className="text-black dark:text-gray-50 text-lg font-bold font-['Poppins-Regular']">
              {isLoading ? "Signing in..." : "Sign in with Google"}
            </Text>
          </View>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
