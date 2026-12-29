// app/user/practice-results.tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Alert,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import ViewShot from "react-native-view-shot";
import Share from "react-native-share";
import * as FileSystem from "expo-file-system";
import SoundManager from "../../components/soundManager";
import { useTheme } from "../../contexts/ThemeContext";
import { getDifficultyLabel, isDifficulty } from "../../utils/practiceDifficulty";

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

export default function PracticeResults() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { isDark } = useTheme();
  const viewShotRef = useRef<ViewShot>(null);
  const cardRef = useRef<View>(null);
  const navigationInProgress = useRef(false);

  // Reset navigation guard when screen gains focus (e.g., coming back from rematch)
  useFocusEffect(
    useCallback(() => {
      navigationInProgress.current = false;
    }, [])
  );

  const {
    topicId,
    topicName,
    topicSymbol,
    score,
    bestScore,
    isNewBestScore,
    timeSpent,
    correctAnswers,
    questionsAttempted,
    totalQuestions,
    difficulty,
  } = params as {
    topicId: string;
    topicName: string;
    topicSymbol: string;
    score: string;
    bestScore?: string;
    isNewBestScore?: string;
    timeSpent: string;
    correctAnswers: string;
    questionsAttempted: string;
    totalQuestions: string;
    difficulty?: string;
  };

  const scoreValue = parseInt(score);
  const bestScoreText = isNewBestScore === "true"
    ? `🎉 New Best Score: ${bestScore}`
    : `Score: ${scoreValue}  •  Best Score: ${bestScore}`;
  const timeSpentValue = parseInt(timeSpent);
  const correctAnswersValue = parseInt(correctAnswers);
  const questionsAttemptedValue = parseInt(questionsAttempted);
  const totalQuestionsValue = parseInt(totalQuestions);
  const sessionLabel = [topicName?.trim(), isDifficulty(difficulty) && getDifficultyLabel(difficulty)]
    .filter(Boolean)
    .join(" • ");

  const [comparisonPercentage, setComparisonPercentage] = useState(0);
  const [userName, setUserName] = useState("player");
  const [fullName, setFullName] = useState("Player");
  const [userAvatar, setUserAvatar] = useState("0");
  const [loading, setLoading] = useState(true);
  const [isSharing, setIsSharing] = useState(false);
  const [userData, setUserData] = useState({ username: "player" });

  useEffect(() => {
    loadPreviousData();

    SoundManager.playSound("victorySoundEffect").catch(console.error);

    const backHandler = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        handleHomeNavigation();
        return true;
      }
    );

    return () => {
      backHandler.remove();
      SoundManager.stopAllSounds().catch(console.error);
    };
  }, []);

  const loadPreviousData = async () => {
    try {
      // Load from AsyncStorage (cached from profile/home screens)
      const cachedData = await AsyncStorage.getItem("userData");
      if (cachedData) {
        const data = JSON.parse(cachedData);
        setUserData(data);
        setUserName(data.username || "player");
        setFullName(data.fullName || "Player");
        setUserAvatar(data.avatar?.toString() || "0");
      }

      // Generate random percentage between 50-90%
      const randomPercentage = Math.floor(Math.random() * 41) + 50;
      setComparisonPercentage(randomPercentage);
    } catch (error) {
      console.error("Error loading data:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleHomeNavigation = useCallback(() => {
    if (navigationInProgress.current) return;
    navigationInProgress.current = true;
    router.replace("/user/home");
  }, [router]);

  const handleRematch = useCallback(() => {
    if (navigationInProgress.current) return;
    navigationInProgress.current = true;
    router.replace({
      pathname: "/user/practice-time-level-selection",
      params: { topicId, topicName, topicSymbol },
    });
  }, [router, topicId, topicName, topicSymbol]);

  const formatTime = (seconds: number) => {
    const totalSeconds = seconds;
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;

    if (hours >= 1) {
      return `${hours}h ${minutes}m ${secs}s`;
    } else if (minutes >= 1) {
      return `${minutes}m ${secs}s`;
    } else {
      return `${secs}s`;
    }
  };

  const getMotivationalQuote = () => {
    return `You are ${comparisonPercentage}% better than others`;
  };

  const getShareMessage = () => {
    const shareMessage = `${shareConfig.additionalText}

🏆 I scored ${scoreValue} points in ${topicName}!
"${getMotivationalQuote()}"

🎯 Use my referral code: ${userName.toUpperCase()}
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

      const uri = await viewShotRef.current.capture();

      if (!uri) {
        throw new Error("Failed to capture screenshot");
      }

      const timestamp = Date.now();
      const fileName = `tezmaths_results_${timestamp}.png`;
      const fileUri = `${FileSystem.documentDirectory}${fileName}`;

      await FileSystem.copyAsync({
        from: uri,
        to: fileUri,
      });

      const fileInfo = await FileSystem.getInfoAsync(fileUri);
      if (!fileInfo.exists) {
        throw new Error("Failed to save screenshot");
      }

      const shareOptions = {
        title: "TezMaths Results",
        message: getShareMessage(),
        url: fileUri,
        type: "image/png",
        filename: fileName,
      };

      await Share.open(shareOptions);

      setTimeout(() => {
        FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(console.warn);
      }, 10000);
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

  if (loading) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg items-center justify-center">
        <ActivityIndicator size="large" color="#F97316" />
      </View>
    );
  }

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
          <ViewShot
            ref={viewShotRef}
            options={{
              format: "png",
              quality: 0.9,
              result: "tmpfile",
              snapshotContentContainer: false,
            }}
            style={{ backgroundColor: isDark ? "#111820" : "white" }}
          >
            <View
              ref={cardRef}
              collapsable={false}
              className="bg-custom-gray dark:bg-dark-surface border-4 border-white dark:border-dark-border p-4 rounded-3xl shadow-xl w-full"
              style={{
                backgroundColor: isDark ? "#111820" : "#f5f5f5",
                shadowColor: "#000",
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.3,
                shadowRadius: 4.65,
                elevation: 8,
              }}
            >
              <View className="items-center mb-6">
                <Text className="text-2xl font-bold text-gray-500 dark:text-gray-300">
                  @{userName}
                </Text>
              </View>

              <View className="rounded-full h-40 w-40 border-4 border-primary bg-white dark:bg-dark-bg overflow-hidden mx-auto">
                <Image
                  source={avatarImages(userAvatar)}
                  style={{ width: "100%", height: "100%" }}
                />
              </View>

              <View className="items-center mb-6">
                <Text className="text-4xl text-center mt-4 font-black uppercase text-primary">
                  {fullName}
                </Text>
                {/* A fixed width, because Android 15+ can hide the last word when the box fits the text exactly. */}
                <View className="w-4/5 bg-primary/10 border border-primary px-4 py-1.5 rounded-full mt-2">
                  <Text className="text-primary text-center font-black text-sm">
                    {sessionLabel}
                  </Text>
                </View>
              </View>

              <Text className="text-2xl font-bold text-center text-black dark:text-gray-50 mb-4">
                {getMotivationalQuote()}
              </Text>

              <Text className="text-3xl font-black text-center text-black dark:text-gray-50 mb-1">
                Question Attempts: {questionsAttemptedValue}
              </Text>

              {/* The best score is empty when it could not be loaded. */}
              {!!bestScore && (
                <Text className="text-xl font-black text-center text-primary mb-1">
                  {bestScoreText}
                </Text>
              )}

              <Text className="text-primary text-base font-medium text-center mb-2">
                Time Spent: {formatTime(timeSpentValue)}
              </Text>

              <Text className="text-2xl mt-2 mb-2 font-black text-center text-white py-2 px-4 mx-auto bg-primary rounded-xl">
                Download Now
              </Text>

              <View className="items-center mb-8 mt-3">
                <Image source={logo} style={{ height: 30, width: 140 }} />
                <Text className="text-black dark:text-gray-50 text-center">
                  Sharpen your speed, master your math!
                </Text>
              </View>
            </View>
          </ViewShot>

          <View className="flex-row justify-between mt-6 w-full max-w-md gap-1">
            <TouchableOpacity
              className="py-3 px-4 border border-black dark:border-dark-border rounded-full flex-1"
              onPress={handleHomeNavigation}
              activeOpacity={0.7}
            >
              <View className="flex-row items-center justify-center gap-2">

                <Text className="font-black text-xl text-black dark:text-gray-50">Home</Text>
                <Image
                  source={require("../../assets/icons/home.png")}
                  style={{ width: 18, height: 18 }}
                  tintColor="#FF6B35"
                />

              </View>
            </TouchableOpacity>

            <TouchableOpacity
              className="py-3 px-4 bg-primary border border-black dark:border-dark-border rounded-full flex-1"
              onPress={handleRematch}
              activeOpacity={0.7}
            >
              <View className="flex-row items-center justify-center gap-2">

                <Text className="font-black text-xl text-white">Rematch</Text>


              </View>
            </TouchableOpacity>

            <TouchableOpacity
              className="py-3 px-4 border border-black dark:border-dark-border rounded-full flex-1"
              onPress={shareImageAndText}
              disabled={isSharing}
              activeOpacity={0.7}
            >

              <View className="flex-row items-center justify-center gap-2">
                <Text className="font-black text-xl text-black dark:text-gray-50">Share</Text>
                <Image
                  source={require("../../assets/icons/share.png")}
                  style={{ width: 18, height: 18 }}
                  tintColor="#FF6B35"
                />
              </View>

            </TouchableOpacity>
          </View>

          <Text className="text-primary text-base mt-3 dark:text-primary">
            TezMaths - Sharpen Your Speed
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}
