import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  BackHandler,
} from "react-native";
import Share from "react-native-share";
import ViewShot from "react-native-view-shot";
import SoundManager from "../../components/soundManager";
import { updateUserScore } from "../../utils/firebaseService";
import UserListenerService from "../../utils/UserListenerService";
import { auth } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";
import { useGuestMode } from "../../utils/GuestModeContext";

// Import logo as a module declaration instead of direct import
const logo = require("../../assets/branding/tezmaths-full-logo.png");

const shareConfig = {
  additionalText:
    "🧮 Discover TezMaths - the ultimate free math-boosting app! Features multiple quizzes, proven tricks, comprehensive guides, and so much more to supercharge your mathematical skills! 🚀",
  playStoreLink:
    "https://play.google.com/store/apps/details?id=com.tezmathsteam.tezmaths",
  downloadText:
    "📲 Download TezMaths now and unlock your mathematical potential!",
  hashtags:
    "#TezMaths #MathQuiz #BrainTraining #Education #MathSkills #LearningApp #FreeApp",
};

export default function ResultsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const cardRef = useRef<View>(null);
  const viewShotRef = useRef<ViewShot>(null);
  const [userData, setUserData] = useState({ username: "player" });
  const [isSharing, setIsSharing] = useState(false);
  const { isDark } = useTheme();
  const { isGuest, incrementQuizCount } = useGuestMode();

  const [isNavigating, setIsNavigating] = useState(false);

  // Parameter parsing (same as original)
  const totalGameTimeMs =
    Number.parseInt(
      Array.isArray(params.totalGameTime)
        ? params.totalGameTime[0]
        : params.totalGameTime || "0"
    ) || 0;
  const quizScore =
    Number.parseInt(
      Array.isArray(params.quizScore)
        ? params.quizScore[0]
        : params.quizScore || "0"
    ) || 0;
  // Points not yet added to totalPoints (quizScore also includes completed levels)
  const unsavedPoints =
    Number.parseInt(
      Array.isArray(params.unsavedPoints)
        ? params.unsavedPoints[0]
        : params.unsavedPoints || "0"
    ) || 0;
  const correctAnswers =
    Number.parseInt(
      Array.isArray(params.correctAnswers)
        ? params.correctAnswers[0]
        : params.correctAnswers || "0"
    ) || 0;
  const totalQuestions =
    Number.parseInt(
      Array.isArray(params.totalQuestions)
        ? params.totalQuestions[0]
        : params.totalQuestions || "1"
    ) || 1;
  const currentLevel =
    Number.parseInt(
      Array.isArray(params.currentLevel)
        ? params.currentLevel[0]
        : params.currentLevel || "1"
    ) || 1;
  const username = Array.isArray(params.username)
    ? params.username[0]
    : params.username || "player";
  const fullname = Array.isArray(params.fullname)
    ? params.fullname[0]
    : params.fullname || "Player";
  const avatar = Array.isArray(params.avatar)
    ? params.avatar[0]
    : params.avatar || "0";
  const isPassed = Array.isArray(params.isPassed)
    ? params.isPassed[0]
    : params.isPassed;

  const percentage = Math.round((correctAnswers / totalQuestions) * 100);

  useEffect(() => {
    return () => {
      // Cleanup on unmount - stop ALL sounds immediately
      SoundManager.nukeSounds().catch(console.error);
    };
  }, []);

  // Update user score in Firebase (skip for guests)
  useEffect(() => {
    const updateScore = async () => {
      try {
        if (isGuest) {
          // Increment guest quiz count instead
          await incrementQuizCount();
          return;
        }
        const userId = auth.currentUser?.uid;
        if (userId && unsavedPoints > 0) {
          const saved = await updateUserScore(userId, unsavedPoints);
          // Read the saved total back so Profile and Home show it without an app restart
          if (saved?.success) await UserListenerService.getInstance().refresh();
        }
      } catch (error) {
        console.error("Error updating score:", error);
      }
    };
    updateScore();
  }, [unsavedPoints, isGuest]);

  useEffect(() => {
    const loadUserData = async () => {
      try {
        const cachedData = await AsyncStorage.getItem("userData");
        if (cachedData) {
          const data = JSON.parse(cachedData);
          setUserData(data);
        }
      } catch (error) {
        console.error("Error loading user data:", error);
      }
    };
    loadUserData();
  }, []);

  const handleHomeNavigation = useCallback(() => {
    if (isNavigating) return;
    setIsNavigating(true);
    router.replace("/user/home");
    setTimeout(() => setIsNavigating(false), 3000); // safety reset if nav stalls
  }, [router, isNavigating]);

  const handleRematch = useCallback(() => {
    if (isNavigating) return;
    setIsNavigating(true);
    router.replace("/user/level-select");
    setTimeout(() => setIsNavigating(false), 3000);
  }, [router, isNavigating]);

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (!isNavigating) {
          handleHomeNavigation();
        }
        return true;
      };
      const backHandler = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => backHandler.remove();
    }, [isNavigating, handleHomeNavigation])
  );

  // Play victory sound when screen is focused
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const playResultSound = async () => {
        try {
          if (quizScore > 0) {
            await SoundManager.playSound("victorySoundEffect");
          }
        } catch (error) {
          // console.error("Error playing result sound:", error);
        }
      };
      playResultSound();

      return () => {
        active = false;
        // IMMEDIATE cleanup - don't wait for promises
        SoundManager.nukeSounds().catch(console.error);
      };
    }, [isPassed, quizScore])
  );

  // Motivational quotes based on performance
  const motivationalQuotes = [
    "You are 17% better than last time",
    "You improved by 12% from your previous attempt",
    "You are 8% better than your last score",
    "Keep practicing to improve more",
    "Practice more to improve your performance",
  ];

  const formatTime = (milliseconds: number) => {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours >= 1) {
      return `${hours}h ${minutes}m ${seconds}s`;
    } else if (minutes >= 1) {
      return `${minutes}m ${seconds}s`;
    } else {
      return `${seconds}s`;
    }
  };

  const getMotivationalQuote = () => {
    if (percentage >= 90) return motivationalQuotes[0];
    if (percentage >= 75) return motivationalQuotes[1];
    if (percentage >= 60) return motivationalQuotes[2];
    if (percentage >= 50) return motivationalQuotes[3];
    return motivationalQuotes[4];
  };

  const getShareMessage = () => {
    const shareMessage = `${shareConfig.additionalText}
      
      🏆 I scored total ${quizScore} points on TezMaths Quiz!
      "${getMotivationalQuote()}"
      
      🎯 Use my referral code: ${userData.username.toUpperCase()}
      👆 Get bonus points when you sign up!
      
      ${shareConfig.playStoreLink}
      
      ${shareConfig.downloadText}
      
      ${shareConfig.hashtags}`;

    return shareMessage;
  };

  const avatarImages = (avatar: string) => {
    switch (avatar) {
      case "0":
        return require("../../assets/avatars/avatar1.jpg");
      case "1":
        return require("../../assets/avatars/avatar2.jpg");
      case "2":
        return require("../../assets/avatars/avatar3.jpg");
      case "3":
        return require("../../assets/avatars/avatar4.jpg");
      case "4":
        return require("../../assets/avatars/avatar5.jpg");
      case "5":
        return require("../../assets/avatars/avatar6.jpg");
      default:
        return require("../../assets/avatars/avatar1.jpg");
    }
  };

  const shareImageAndText = async () => {
    setIsSharing(true);
    try {
      if (!viewShotRef.current) throw new Error("ViewShot ref not available");

      // Capture the screenshot with better options
      const uri = await viewShotRef.current.capture();

      if (!uri) {
        throw new Error("Failed to capture screenshot");
      }

      // Create a proper file in the app's document directory
      const timestamp = Date.now();
      const fileName = `tezmaths_result_${timestamp}.png`;
      const fileUri = `${FileSystem.documentDirectory}${fileName}`;

      // Copy to permanent location
      await FileSystem.copyAsync({
        from: uri,
        to: fileUri,
      });

      // Verify file exists
      const fileInfo = await FileSystem.getInfoAsync(fileUri);
      if (!fileInfo.exists) {
        throw new Error("Failed to save screenshot");
      }

      // Share using the file URI directly (NOT base64)
      const shareOptions = {
        title: "TezMaths Quiz Results",
        message: getShareMessage(),
        url: fileUri,
        type: "image/png",
        filename: fileName, // Add filename
      };

      await Share.open(shareOptions);

      // Optional: Clean up after successful share (with delay)
      setTimeout(() => {
        FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(
          console.warn
        );
      }, 10000); // Clean up after 10 seconds
    } catch (error: any) {
      if (error.message === "User did not share") {
        // User cancelled — not an error, just ignore
      } else {
        console.warn("Share error:", error.message);
        Alert.alert(
          "Sharing failed",
          `Error: ${error.message}\n\nTry again or check your device permissions.`
        );
      }
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <ScrollView
      className="bg-white dark:bg-dark-bg"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        flexGrow: 1,
      }}
      showsVerticalScrollIndicator={false}
    >
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center p-4">
        <View className="scale-90 w-full items-center">
          {/* Shareable Card wrapped in ViewShot */}
          <ViewShot
            ref={viewShotRef}
            options={{
              format: "png",
              quality: 0.9,
              result: "tmpfile",
              snapshotContentContainer: false,
            }}
            style={{ backgroundColor: isDark ? "#080D14" : "white" }}
          >
            <View
              ref={cardRef}
              collapsable={false}
              className="bg-custom-gray border-4 border-white dark:border-dark-elevated p-4 rounded-3xl shadow-xl w-full"
              style={{
                backgroundColor: isDark ? "#111820" : "#f5f5f5",
              }}
            >
              <View className="items-center mb-6">
                <Text className="text-2xl font-bold text-gray-500 dark:text-gray-300">
                  @{username}
                </Text>
              </View>

              <View className="rounded-full h-40 w-40 border-4 border-primary bg-white dark:bg-gray-700 overflow-hidden mx-auto">
                <Image
                  source={avatarImages(avatar)}
                  style={{ width: "100%", height: "100%" }}
                />
              </View>

              <View className="items-center mb-6">
                <Text className="text-4xl text-center mt-4 font-black uppercase text-primary">
                  {fullname}
                </Text>
              </View>

              <Text className="text-2xl font-bold text-center text-black dark:text-gray-50 mb-4">
                {getMotivationalQuote()}
              </Text>
              <Text className="text-3xl font-black text-center text-black dark:text-gray-50 mb-1">
                Score: {quizScore}
              </Text>

              <Text className="text-primary text-base font-medium text-center mb-2">
                Time Spent: {formatTime(totalGameTimeMs)}
              </Text>

              <Text className="text-2xl mt-2 mb-2 font-black text-center text-white py-2 px-4 mx-auto bg-primary rounded-xl">
                Download Now
              </Text>

              <View className="items-center mb-8 mt-3">
                <Image source={logo} style={{ height: 30, width: 140 }} tintColor={isDark ? "#FFFFFF" : undefined} />

                <Text className="text-black dark:text-gray-300 text-center">
                  Sharpen your speed, master your math!
                </Text>
              </View>
            </View>
          </ViewShot>

          {/* Guest registration banner */}
          {isGuest && (
            <View className="mt-5 w-full max-w-md bg-orange-50 dark:bg-orange-900/20 border border-primary rounded-2xl px-4 py-3 items-center">
              <Text className="text-gray-700 dark:text-gray-200 text-sm text-center mb-2">
                Register to save your score to the leaderboard
              </Text>
              <TouchableOpacity
                onPress={() => router.push("/signup")}
                className="bg-primary rounded-xl px-5 py-2"
                activeOpacity={0.85}
              >
                <Text className="text-white font-bold text-sm">Register Now</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Action Buttons */}
          <View className="flex-row justify-between mt-5 w-full max-w-md gap-1">
            <TouchableOpacity
              className="py-3 px-4 flex-1 border border-black dark:border-gray-500 rounded-full"
              onPress={handleRematch}
              disabled={isNavigating}
              activeOpacity={0.7}
            >
              <View className="flex flex-row items-center justify-center gap-2">
                <Text className="font-black text-xl text-center text-black dark:text-gray-50">
                  Rematch
                </Text>
              </View>
            </TouchableOpacity>
          </View>
          {/* Action Buttons */}
          <View className="flex-row justify-between mt-1.5 w-full max-w-md gap-1">
            <TouchableOpacity
              className="py-3 px-4 flex-1 border border-black dark:border-gray-500 rounded-full"
              onPress={handleHomeNavigation}
              disabled={isNavigating}
              activeOpacity={0.7}
            >
              <View className="flex flex-row items-center justify-center gap-2">
                <Text className="font-black text-xl text-center text-black dark:text-gray-50">Home</Text>
                <Image
                  source={require("../../assets/icons/home.png")}
                  style={{ width: 18, height: 18 }}
                  tintColor={"#FF6B35"}
                />
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              className="py-3 px-4 flex-1 border border-black dark:border-gray-500 rounded-full"
              onPress={shareImageAndText}
              disabled={isSharing}
              activeOpacity={0.7}
            >
              <View className="flex flex-row items-center justify-center gap-2">
                <Text className="font-black text-xl text-center text-black dark:text-gray-50">Share</Text>
                <Image
                  source={require("../../assets/icons/share.png")}
                  style={{ width: 18, height: 18 }}
                  tintColor={"#FF6B35"}
                />
              </View>
            </TouchableOpacity>
          </View>

          {/* Footer */}
          <Text className="text-primary text-base mt-3">
            TezMaths - Sharpen Your Speed
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}
