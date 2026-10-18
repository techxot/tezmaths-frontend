import AsyncStorage from "@react-native-async-storage/async-storage";
import { useLocalSearchParams, useRouter } from "expo-router";
import { get, ref, update } from "firebase/database";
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
import { useGuestMode } from "../../utils/GuestModeContext";
import { ReferralHandler } from "../../utils/referralsHandler";
import {
  checkUsernameAvailability as checkUsernameAvailabilityService,
  buildRegistrationUpdate,
} from "../../utils/usernameService";

// Define the user data interface
interface UserData {
  fullName: string;
  username: string;
  phoneNumber: string;
  email: string | string[];
  avatar: number;
  isnewuser: boolean;
  streak: number;
  lastCompletionDate: any;
  highestCompletedLevelCompleted: number;
  levelsScores: any[];
  referrals: number;
  totalPoints: number;
  xp: number;
  highScore: number;
  photoURL?: string;
  providerId?: string;
  createdAt?: string;
}

// Avatar options
const avatarOptions = [
  { id: 0, source: require("../../assets/avatars/avatar1.jpg") },
  { id: 1, source: require("../../assets/avatars/avatar2.jpg") },
  { id: 2, source: require("../../assets/avatars/avatar3.jpg") },
  { id: 3, source: require("../../assets/avatars/avatar4.jpg") },
  { id: 4, source: require("../../assets/avatars/avatar5.jpg") },
  { id: 5, source: require("../../assets/avatars/avatar6.jpg") },
];

export default function RegisterScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const { clearGuestMode } = useGuestMode();
  const params = useLocalSearchParams();
  const { email, isGoogleUser, displayName, userId, isReturningUser } = params;

  const [fullName, setFullName] = useState((displayName as string) || "");
  const [username, setUsername] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [selectedAvatar, setSelectedAvatar] = useState(0);
  const [referralCode, setReferralCode] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState(true);
  const [isReturningIncompleteUser, setIsReturningIncompleteUser] =
    useState(false);

  useEffect(() => {
    const loadPendingReferralCode = async () => {
      try {
        // First check if referral code was passed in params (from signup/login)
        const paramsReferralCode = Array.isArray(params.referralCode)
          ? params.referralCode[0]
          : params.referralCode;

        if (paramsReferralCode && paramsReferralCode.trim() !== "") {
          setReferralCode(paramsReferralCode.trim());
          return;
        }

        // If no params referral code, check for pending one from deep links
        const referralHandler = ReferralHandler.getInstance();
        const pendingCode = await referralHandler.getPendingReferralCode();

        if (pendingCode && !referralCode) {
          setReferralCode(pendingCode);
          await referralHandler.clearPendingReferralCode();
        }
      } catch (error) {
        console.error("Error loading pending referral code:", error);
      }
    };

    loadPendingReferralCode();
  }, [params.referralCode]);

  const [focusField, setFocusField] = useState(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // **NEW: Load existing data for returning users**
  useEffect(() => {
    const loadExistingUserData = async () => {
      if (isReturningUser === "true" && userId) {
        setIsReturningIncompleteUser(true);

        try {
          const userIdToUse = Array.isArray(userId) ? userId[0] : userId;
          // Read isolated fields — avoids downloading contacts under profile node
          const [fSnap, uSnap, pSnap, aSnap] = await Promise.all([
            get(ref(database, `users/${userIdToUse}/profile/fullName`)),
            get(ref(database, `users/${userIdToUse}/profile/username`)),
            get(ref(database, `users/${userIdToUse}/profile/phoneNumber`)),
            get(ref(database, `users/${userIdToUse}/profile/avatar`)),
          ]);

          // Pre-fill form with existing data
          if (fSnap.exists() && fSnap.val() && !fullName) setFullName(fSnap.val());
          if (uSnap.exists() && uSnap.val() && !username) setUsername(uSnap.val());
          if (pSnap.exists() && pSnap.val() && !phoneNumber) setPhoneNumber(pSnap.val());
          if (aSnap.exists() && aSnap.val() !== undefined) setSelectedAvatar(aSnap.val());
        } catch (error) {
          console.error("Error loading existing user data:", error);
        }
      }
    };

    loadExistingUserData();
  }, [isReturningUser, userId]);

  // Auth is guaranteed by the time we reach this screen (user came from signup/login).
  // No redirect needed here — if auth somehow lapses, the root layout handles it.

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

  const validatePhoneNumber = useCallback(() => {
    if (
      !phoneNumber ||
      phoneNumber.length > 11 ||
      phoneNumber.length < 10 ||
      !/^\d+$/.test(phoneNumber)
    ) {
      setPhoneError("Please enter a valid phone number (10 digits)");
      return false;
    }
    setPhoneError("");
    return true;
  }, [phoneNumber]);

  const findUserByUsername = useCallback(async (searchUsername) => {
    if (!searchUsername) return null;

    try {
      // O(1) lookup via usernames index instead of downloading all users
      const normalized = searchUsername.toLowerCase();
      const usernameRef = ref(database, `usernames/${normalized}`);
      const usernameSnap = await get(usernameRef);

      if (!usernameSnap.exists()) return null;

      const userId = usernameSnap.val();
      if (!userId) return null;

      // Fetch only the specific user's stats data (for referral processing)
      const userRef = ref(database, `users/${userId}/stats`);
      const userSnap = await get(userRef);

      if (!userSnap.exists()) return null;

      return { userId, userData: userSnap.val() };
    } catch (error) {
      return null;
    }
  }, []);

  const processReferral = useCallback(
    async (referralUsername) => {
      try {
        // Prevent self-referral
        if (username.toLowerCase() === referralUsername.toLowerCase()) {
          return false;
        }

        const referrerResult = await findUserByUsername(
          referralUsername.toLowerCase()
        );

        if (!referrerResult || !referrerResult.userData) {
          return false;
        }

        const { userId: referrerId, userData: referrerData } = referrerResult;

        // Update referrer's stats
        const currentReferrals =
          typeof referrerData.referrals === "number"
            ? referrerData.referrals
            : 0;
        const updatedReferrals = currentReferrals + 1;

        // Give 100 XP to referrer (upliner)
        const referralXP = 100;
        const currentXP =
          typeof referrerData.xp === "number" ? referrerData.xp : 0;
        const updatedXP = currentXP + referralXP;

        const referrerRef = ref(database, `users/${referrerId}/stats`);
        await update(referrerRef, {
          referrals: updatedReferrals,
          xp: updatedXP,
        });

        return true;
      } catch (error) {
        return false;
      }
    },
    [username, findUserByUsername]
  );

  const checkUsernameAvailability = useCallback(async () => {
    if (!username) return;

    try {
      const isAvailable = await checkUsernameAvailabilityService(username);
      setUsernameAvailable(isAvailable);
      return isAvailable;
    } catch (error) {
      setUsernameAvailable(true);
      return true;
    }
  }, [username]);

  const handleUsernameChange = useCallback((value) => {
    const sanitizedValue = value.replace(/[^a-zA-Z0-9]/g, "").slice(0, 15);
    setUsername(sanitizedValue);
  }, []);

  // **NEW: Get appropriate header text**
  const getHeaderText = () => {
    if (isReturningIncompleteUser) {
      return "Complete Your Profile";
    }
    return "Setup Your Profile";
  };

  // **NEW: Get appropriate button text**
  const getButtonText = () => {
    if (isReturningIncompleteUser) {
      return isProcessing ? "Updating..." : "Complete Profile";
    }
    return isProcessing ? "Processing..." : "Complete Registration";
  };

  const handleRegister = useCallback(async () => {
    if (isProcessing) return;

    try {
      setIsProcessing(true);
      setErrorMessage("");

      // Validation checks
      if (!fullName || !username || !phoneNumber) {
        setErrorMessage("All fields are required");
        setIsProcessing(false);
        return;
      }

      if (!usernameAvailable) {
        setErrorMessage("Username is already taken");
        setIsProcessing(false);
        return;
      }

      if (!validatePhoneNumber()) {
        setErrorMessage("Please correct the errors");
        setIsProcessing(false);
        return;
      }

      // Get current user ID
      const currentUser = auth.currentUser;
      const userIdToUse =
        (Array.isArray(userId) ? userId[0] : userId) || currentUser?.uid;
      if (!userIdToUse) {
        console.error("No user ID available");
        setErrorMessage("Authentication error. Please login again.");
        router.push("/login");
        return;
      }

      // Process referral if provided
      let referralSuccess = false;
      if (referralCode && referralCode.trim() !== "") {
        referralSuccess = await processReferral(referralCode.trim());
      }

      // Create user data object â€” only profile fields that registration manages
      // Note: username is handled by buildRegistrationUpdate (writes to both users/{uid}/username and usernames/{normalized})
      const registrationData: any = {
        fullName,
        phoneNumber,
        email: (Array.isArray(email) ? email[0] : email) || "",
        avatar: selectedAvatar,
        isnewuser: false, // Mark registration as COMPLETE
      };

      // Only set these defaults for BRAND NEW users, not returning users
      if (!isReturningIncompleteUser) {
        registrationData.streak = 0;
        registrationData.lastCompletionDate = null;
        registrationData.highestCompletedLevelCompleted = 0;
        registrationData.levelsScores = [];
        registrationData.referrals = 0;
        registrationData.totalPoints = 0;
        registrationData.xp = referralSuccess ? 5 : 0;
        registrationData.highScore = 0;
      } else {
        // For returning users, only update XP if referral succeeded
        if (referralSuccess) {
          const userRef = ref(database, `users/${userIdToUse}/stats`);
          const existingSnap = await get(userRef);
          const existingXp = existingSnap.exists() ? (existingSnap.val().xp || 0) : 0;
          registrationData.xp = existingXp + 5;
        }
      }

      // If this is a Google user, preserve some Google-specific fields
      if (isGoogleUser === "true") {
        // Read isolated fields only — avoids downloading contacts under profile node
        const [photoSnap, provSnap, createdSnap] = await Promise.all([
          get(ref(database, `users/${userIdToUse}/profile/photoURL`)),
          get(ref(database, `users/${userIdToUse}/profile/providerId`)),
          get(ref(database, `users/${userIdToUse}/profile/createdAt`)),
        ]);
        registrationData.photoURL = photoSnap.val() || "";
        registrationData.providerId = provSnap.val() || "google.com";
        registrationData.createdAt = createdSnap.val() || new Date().toISOString();
      }

      // USE multi-path update to atomically write to both users/{userId} and usernames/{normalized}
      const registrationUpdates = buildRegistrationUpdate(
        userIdToUse,
        username,
        registrationData
      );
      await update(ref(database), registrationUpdates);

      // ── Guest progress migration ─────────────────────────────────────────────
      // If this user was previously a guest (anonymous), migrate their quiz progress
      // to Firebase. The guestCompletedLevels / guestCurrentLevel / guestTotalPoints
      // keys were written by quiz-screen during guest level completions.
      let migratedCurrentLevel = 1;
      let migratedTotalPoints = 0;
      let migratedCompletedLevels: Record<string, boolean> = {};

      const [guestCompletedRaw, guestCurrentLevelRaw, guestTotalPointsRaw] = await Promise.all([
        AsyncStorage.getItem('guestCompletedLevels').catch(() => null),
        AsyncStorage.getItem('guestCurrentLevel').catch(() => null),
        AsyncStorage.getItem('guestTotalPoints').catch(() => null),
      ]);

      if (guestCompletedRaw || guestCurrentLevelRaw) {
        migratedCompletedLevels = guestCompletedRaw ? JSON.parse(guestCompletedRaw) : {};
        migratedCurrentLevel = guestCurrentLevelRaw ? parseInt(guestCurrentLevelRaw, 10) : 1;
        migratedTotalPoints = guestTotalPointsRaw ? parseInt(guestTotalPointsRaw, 10) : 0;

        const statsRef = ref(database, `users/${userIdToUse}/stats`);
        const progressRef = ref(database, `users/${userIdToUse}/progress`);

        const migratedStatsUpdates: Record<string, any> = {};
        if (migratedCurrentLevel > 1) {
          migratedStatsUpdates.currentLevel = migratedCurrentLevel;
        }
        if (migratedTotalPoints > 0) {
          migratedStatsUpdates.totalPoints = migratedTotalPoints;
        }

        const migratedProgressUpdates: Record<string, boolean> = {};
        Object.entries(migratedCompletedLevels).forEach(([level, completed]) => {
          if (completed === true) {
            migratedProgressUpdates[`completedLevels/${level}`] = true;
          }
        });

        await Promise.all([
          Object.keys(migratedStatsUpdates).length > 0
            ? update(statsRef, migratedStatsUpdates)
            : Promise.resolve(),
          Object.keys(migratedProgressUpdates).length > 0
            ? update(progressRef, migratedProgressUpdates)
            : Promise.resolve(),
        ]);

        // Clean up guest progress keys
        await Promise.all([
          AsyncStorage.removeItem('guestCompletedLevels').catch(() => {}),
          AsyncStorage.removeItem('guestCurrentLevel').catch(() => {}),
          AsyncStorage.removeItem('guestTotalPoints').catch(() => {}),
        ]);
      }
      // ── End guest progress migration ─────────────────────────────────────────

      // Build cache from data we already have in memory — no re-read needed.
      // buildRegistrationUpdate categorizes fields into profile/stats/progress,
      // so we reconstruct the flat user object from the same source data.
      const fullUserData = {
        username: username.toLowerCase(),
        fullName,
        avatar: selectedAvatar,
        email: (Array.isArray(email) ? email[0] : email) || "",
        phoneNumber,
        streak: registrationData.streak ?? 0,
        totalPoints: migratedTotalPoints > 0 ? migratedTotalPoints : (registrationData.totalPoints ?? 0),
        xp: registrationData.xp ?? 0,
        highScore: registrationData.highScore ?? 0,
        referrals: registrationData.referrals ?? 0,
        currentLevel: migratedCurrentLevel > 1 ? migratedCurrentLevel : (registrationData.currentLevel ?? 1),
        highestCompletedLevelCompleted: registrationData.highestCompletedLevelCompleted ?? 0,
        lastCompletionDate: registrationData.lastCompletionDate ?? null,
        completedLevels: Object.keys(migratedCompletedLevels).length > 0 ? migratedCompletedLevels : (registrationData.completedLevels ?? {}),
        isnewuser: false,
      };
      await AsyncStorage.setItem("userData", JSON.stringify(fullUserData));
      await AsyncStorage.setItem("lastLogin", Date.now().toString());
      // Cache registration status so index.tsx skips the Firebase re-read on next open
      await AsyncStorage.setItem("regStatus", "complete");
      await AsyncStorage.setItem("regStatusTime", Date.now().toString());

      // Show success message for returning users
      if (isReturningIncompleteUser) {
        Alert.alert(
          "Profile Complete!",
          "Welcome back! Your profile has been completed successfully.",
          [{
            text: "Continue",
            onPress: async () => {
              clearGuestMode();
              await AsyncStorage.removeItem("guestQuizCount").catch(() => {});
              // Update UserListenerService cache so profile/home show updated data instantly
              try {
                const ULS = (await import("../../utils/UserListenerService")).default;
                ULS.getInstance().updateProfileLocally(fullUserData);
                ULS.getInstance().updateStatsLocally(fullUserData);
                await ULS.getInstance().refresh(true);
              } catch (_) {}
              router.replace("/user/home");
            }
          }]
        );
      } else {
        clearGuestMode();
        await AsyncStorage.removeItem("guestQuizCount").catch(() => {});
        // Update UserListenerService cache so profile/home show updated data instantly
        try {
          const ULS = (await import("../../utils/UserListenerService")).default;
          ULS.getInstance().updateProfileLocally(fullUserData);
          ULS.getInstance().updateStatsLocally(fullUserData);
          await ULS.getInstance().refresh(true);
        } catch (_) {}
        router.replace("/user/home");
      }
    } catch (error) {
      console.error("Registration failed:", error);
      setErrorMessage(
        `Registration failed: ${error.message || "Please try again."}`
      );
    } finally {
      setIsProcessing(false);
    }
  }, [
    isProcessing,
    fullName,
    username,
    phoneNumber,
    usernameAvailable,
    validatePhoneNumber,
    email,
    selectedAvatar,
    referralCode,
    processReferral,
    isGoogleUser,
    router,
    userId,
    isReturningIncompleteUser,
  ]);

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
        keyboardShouldPersistTaps="handled"
      >
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#1A1A2E" : "#ffffff"} />

        <Text className="text-4xl text-black dark:text-gray-50 font-black text-center mb-4 font-['Poppins-Bold']">
          {getHeaderText()}
        </Text>

        {/* Avatar Selection */}
        <View className="mb-6 w-full">
          <Text className="text-lg text-black dark:text-gray-50 font-semibold text-center mb-4 font-['Poppins-SemiBold']">
            Choose your avatar
          </Text>
          <View className="flex-row flex-wrap justify-center">
            {avatarOptions.map((avatar) => (
              <TouchableOpacity
                key={avatar.id}
                onPress={() => setSelectedAvatar(avatar.id)}
                className={`m-2 p-2 rounded-full border-2 ${selectedAvatar === avatar.id
                    ? "border-primary"
                    : "border-gray-300 dark:border-dark-border"
                  }`}
                activeOpacity={0.8}
              >
                <Image
                  source={avatar.source}
                  className="w-16 h-20 rounded-full"
                  resizeMode="cover"
                />
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Name Input */}
        <View className="mb-4 w-full">
          <Text className="text-base text-black dark:text-gray-50 font-medium mb-2 font-['Poppins-Regular']">
            Name
          </Text>
          <TextInput
            className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${focusField === "fullname" ? "border-2 border-primary" : ""
              }`}
            onFocus={() => setFocusField("fullname")}
            onBlur={() => setFocusField(null)}
            placeholder="Enter your full name"
            placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
            onChangeText={setFullName}
            value={fullName}
            returnKeyType="next"
            blurOnSubmit={false}
          />
        </View>

        {/* Username Input */}
        <View className="mb-4 w-full">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-base text-black dark:text-gray-50 font-medium font-['Poppins-Regular']">
              Username
            </Text>
            {username ? (
              <Text
                className={`text-sm font-medium font-['Poppins-Regular'] ${usernameAvailable ? "text-green-600" : "text-red-500"
                  }`}
              >
                {usernameAvailable ? "Available" : "Taken"}
              </Text>
            ) : null}
          </View>
          <TextInput
            className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${focusField === "username" ? "border-2 border-primary" : ""
              }`}
            onFocus={() => setFocusField("username")}
            onBlur={() => {
              setFocusField(null);
              checkUsernameAvailability();
            }}
            placeholder="Choose a username"
            placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
            onChangeText={handleUsernameChange}
            value={username}
            returnKeyType="next"
            blurOnSubmit={false}
          />
        </View>

        {/* Phone Input */}
        <View className="mb-4 w-full">
          <Text className="text-base text-black dark:text-gray-50 font-medium mb-2 font-['Poppins-Regular']">
            Phone
          </Text>
          <TextInput
            className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${focusField === "phonenumber" ? "border-2 border-primary" : ""
              }`}
            onFocus={() => setFocusField("phonenumber")}
            onBlur={() => {
              setFocusField(null);
              validatePhoneNumber();
            }}
            placeholder="Enter your phone number"
            placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
            keyboardType="numeric"
            onChangeText={setPhoneNumber}
            value={phoneNumber}
            returnKeyType="next"
            blurOnSubmit={false}
          />
          {phoneError ? (
            <Text className="text-red-500 text-sm mt-1 font-['Poppins-Regular']">
              {phoneError}
            </Text>
          ) : null}
        </View>

        {/* Referral Code Input */}
        <View className="mb-6 w-full">
          <Text className="text-base text-black dark:text-gray-50 font-medium mb-2 font-['Poppins-Regular']">
            Referral Code (Optional)
          </Text>
          <TextInput
            className={`bg-gray-100 dark:bg-gray-800 text-black dark:text-gray-50 py-4 px-5 rounded-xl mb-4 w-full text-base font-['Poppins-Regular'] dark:border-dark-border ${focusField === "refercode" ? "border-2 border-primary" : ""
              }`}
            onFocus={() => setFocusField("refercode")}
            onBlur={() => setFocusField(null)}
            placeholder="Enter friend's username"
            placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
            onChangeText={setReferralCode}
            value={referralCode}
            returnKeyType="done"
            onSubmitEditing={handleRegister}
          />
        </View>

        {/* Error Message */}
        {errorMessage ? (
          <Text className="text-red-500 text-sm text-center font-['Poppins-Regular'] mb-4">
            {errorMessage}
          </Text>
        ) : null}

        {/* Continue Button */}
        <TouchableOpacity
          className={`bg-primary py-3 px-8 rounded-2xl items-center justify-center w-full ${isProcessing ? "opacity-70" : ""
            }`}
          onPress={handleRegister}
          disabled={isProcessing}
          activeOpacity={0.8}
        >
          <Text className="text-white text-xl font-bold font-['Poppins-SemiBold'] text-center">
            {getButtonText()}
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}
