// app/user/leaderboard.tsx
import { FontAwesome } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  RefreshControl,
  Text,
  View,
} from "react-native";
import { auth } from "../../firebase/firebaseConfig";
import { DataManager } from "@/utils/DataManager";
import { API_URL } from "@/utils/apiConfig";
import { useTheme } from "../../contexts/ThemeContext";
import { useGuestMode } from "../../utils/GuestModeContext";

interface LeaderboardUser {
  id: string;
  username: string;
  highScore: number;
  highScoreTime: number;
  fullName: string;
  rank: number;
}

interface LeaderboardResponse {
  leaderboard: {
    userId: string;
    fullName: string;
    username: string;
    highScore: number;
    highScoreTime: number;
    rank: number;
  }[];
  currentUser?: {
    userId: string;
    fullName: string;
    username: string;
    highScore: number;
    highScoreTime: number;
    rank: number;
  };
}

interface Feedback {
  name: string;
  message: string;
}

// Feedback data
const FEEDBACK_NAMES = [
  "Aarav", "Priya", "Rohit", "Neha", "Aditya",
  "Kavya", "Siddharth", "Anjali", "Vikram", "Pooja",
];

const FEEDBACK_MESSAGES = [
  "Tezmaths ne meri calculation speed itni improve kar di. Tension hi nahi rahi exams mein. Finally selected!",
  "SSC preparation ke liye speed + accuracy dono chahiye hoti hai. Is app ne dono ek saath improve karne mein help ki. Best practice app.",
  "Pehle maths boring lagti thi. Ab calculation game jaisi lagti hai — roz naya challenge milta hai.",
  "Competitive exams ke liye fast calculation critical hoti hai. Tez Maths ne real exam level ready kar diya.",
  "Roz sirf 15–20 minute practice, phir bhi noticeable improvement feel hota hai. Very useful app.",
  "Casually use karna shuru kiya tha, par honestly mental maths kaafi sharp ho gayi. Unexpected improvement.",
  "Accuracy ke saath speed improve karna mushkil hota hai, par Tez Maths ne dono balance karwa diya.",
  "Bank aur SSC ke mock se pehle Tez Maths pe practice jrur kro — confidence level alag hi hoga.",
  "Simple UI, no distraction, sirf pure maths practice. Exactly jo chahiye tha.",
  "Har level complete karne ka alag satisfaction hota hai. Pata hi nahi chala kab maths practice aadat ban gayi.",
];

const formatTime = (milliseconds: number): string => {
  if (!milliseconds || milliseconds <= 0) return "—";
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours >= 1) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes >= 1) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
};

export default function LeaderboardScreen() {
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(auth.currentUser?.uid);
  const [quizMasters, setQuizMasters] = useState<LeaderboardUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [currentFeedbackIndex, setCurrentFeedbackIndex] = useState(0);
  const [cachedData, setCachedData] = useState<LeaderboardUser[] | null>(null);
  const [lastFetchTime, setLastFetchTime] = useState<number>(0);
  const { isDark } = useTheme();
  const { isGuest } = useGuestMode();

  const CACHE_DURATION = 10 * 60 * 1000;

  // Ensure we pick up the auth state even if it settles after mount
  useEffect(() => {
    if (!currentUserId && auth.currentUser?.uid) {
      setCurrentUserId(auth.currentUser.uid);
    }
    // Also listen for auth changes (login/register)
    const unsubscribe = auth.onAuthStateChanged((user: any) => {
      if (user?.uid) setCurrentUserId(user.uid);
    });
    return () => unsubscribe();
  }, []);

  const generateFeedbacks = useCallback((): Feedback[] => {
    const feedbacks: Feedback[] = [];
    const usedIndices = new Set<number>();

    while (feedbacks.length < 10) {
      const randomIndex = Math.floor(Math.random() * FEEDBACK_MESSAGES.length);
      if (!usedIndices.has(randomIndex)) {
        usedIndices.add(randomIndex);
        feedbacks.push({
          name: FEEDBACK_NAMES[feedbacks.length],
          message: FEEDBACK_MESSAGES[randomIndex],
        });
      }
    }
    return feedbacks;
  }, []);

  const [feedbacks] = useState<Feedback[]>(generateFeedbacks());

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentFeedbackIndex((prev) => (prev + 1) % feedbacks.length);
    }, 10000);
    return () => clearInterval(interval);
  }, [feedbacks.length]);

  // Initial load only
  useEffect(() => {
    if (currentUserId) {
      fetchLeaderboard();
    }
  }, [currentUserId]);

  const fetchLeaderboard = async (forceRefresh: boolean = false) => {
    try {
      const now = Date.now();
      if (!forceRefresh && cachedData && now - lastFetchTime < CACHE_DURATION) {
        setQuizMasters(cachedData);
        setLoading(false);
        return;
      }

      // Show cached data immediately while refreshing in background
      if (cachedData && cachedData.length > 0) {
        setQuizMasters(cachedData);
        setLoading(false);
      } else {
        setLoading(true);
      }

      // Get Firebase ID token for authenticated request
      const idToken = await auth.currentUser?.getIdToken();

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (idToken) {
        headers["Authorization"] = `Bearer ${idToken}`;
      }

      const response = await fetch(`${API_URL}/api/leaderboard`, { headers });

      if (!response.ok) {
        throw new Error(`Leaderboard request failed with status ${response.status}`);
      }

      const data: LeaderboardResponse = await response.json();

      // Map response to LeaderboardUser format for display
      const topUsers: LeaderboardUser[] = data.leaderboard.map((entry) => ({
        id: entry.userId,
        username: entry.username,
        highScore: entry.highScore,
        highScoreTime: entry.highScoreTime,
        fullName: entry.fullName,
        rank: entry.rank,
      }));

      let finalLeaderboard = [...topUsers];

      // Append current user if they are outside top 10 (skip for guests)
      if (data.currentUser && !isGuest) {
        finalLeaderboard.push({
          id: data.currentUser.userId,
          username: data.currentUser.username,
          highScore: data.currentUser.highScore,
          highScoreTime: data.currentUser.highScoreTime,
          fullName: data.currentUser.fullName,
          rank: data.currentUser.rank,
        });
      }

      setQuizMasters(finalLeaderboard);
      setCachedData(finalLeaderboard);
      setLastFetchTime(now);
      DataManager.setLeaderboardData(finalLeaderboard);
    } catch (error) {
      console.error("Failed to fetch leaderboard:", error);
      // If we have cached data, keep showing it on error
      if (!cachedData || cachedData.length === 0) {
        setQuizMasters([]);
      }
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await fetchLeaderboard(true);
    } catch (error) {
      console.error("Refresh error:", error);
    } finally {
      setRefreshing(false);
    }
  };

  const renderFeedbackSection = () => {
    const currentFeedback = feedbacks[currentFeedbackIndex];

    return (
      <View className="mx-4 my-4">
        <View className="bg-light-orange dark:bg-dark-surface rounded-xl p-4 border border-primary/30 dark:border-dark-border">
          <View className="bg-white dark:bg-dark-bg rounded-lg p-3 mb-3">
            <Text className="text-gray-700 dark:text-gray-300 text-sm leading-5 italic">
              "{currentFeedback.message}"
            </Text>
          </View>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center">
              <View className="bg-primary/10 rounded-full w-8 h-8 items-center justify-center mr-2">
                <FontAwesome name="user" size={14} color="#FF6B35" />
              </View>
              <Text className="text-sm font-bold text-gray-800 dark:text-gray-100">
                {currentFeedback.name}
              </Text>
            </View>
            <View className="flex-row items-center">
              {feedbacks.map((_, index) => (
                <View
                  key={index}
                  className={`w-1.5 h-1.5 rounded-full mx-0.5 ${index === currentFeedbackIndex ? "bg-primary w-4" : "bg-gray-300 dark:bg-gray-600"
                    }`}
                />
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  };

  const renderQuizMaster = ({ item }: { item: LeaderboardUser }) => {
    const isCurrentUser = item.id === currentUserId;
    const topRankedUsers = quizMasters.filter((user) => user.rank <= 10);
    const isAfterTopRanked = item.rank > 10 && topRankedUsers.length > 0;
    const showSeparator = isAfterTopRanked && isCurrentUser;
    const showFeedbackSection = item.rank === 10;

    const getMedalIcon = (rank: number) => {
      switch (rank) {
        case 1: return <FontAwesome name="trophy" size={20} color="#FFD700" />;
        case 2: return <FontAwesome name="trophy" size={18} color="#C0C0C0" />;
        case 3: return <FontAwesome name="trophy" size={16} color="#CD7F32" />;
        default: return null;
      }
    };

    return (
      <>
        {showSeparator && (
          <View className="mx-4 my-3 flex-row items-center">
            <View className="flex-1 h-px bg-gray-300 dark:bg-dark-border" />
            <Text className="mx-3 text-gray-500 dark:text-gray-400 text-sm font-medium">Your Rank</Text>
            <View className="flex-1 h-px bg-gray-300 dark:bg-dark-border" />
          </View>
        )}

        <View className={`flex-row items-center p-4 mb-0 mx-0 ${isCurrentUser ? "bg-primary/10 border-l-4 border-primary" : ""
          }`}>
          <View className={`min-w-12 w-fit h-8 rounded-full justify-center items-center mr-4 ${isCurrentUser ? "bg-primary border-2 border-primary" : "bg-primary"
            }`}>
            <Text className="text-white text font-black">{item.rank}</Text>
          </View>

          <View className="flex-1">
            <View className="flex-row items-center mb-1">
              <FontAwesome
                name={isCurrentUser ? "user" : "user-circle"}
                size={16}
                color={isCurrentUser ? "#FF6B35" : isDark ? "#D1D5DB" : "#6B7280"}
                className="mr-2"
              />
              <Text className={`text-base font-semibold ${isCurrentUser ? "text-primary" : "text-black dark:text-gray-50"
                }`}>
                {isCurrentUser ? `${item.fullName} (You)` : item.fullName}
              </Text>
            </View>
            <View className="flex-col">
              <View className="flex-row items-center">
                <FontAwesome
                  name="star"
                  size={14}
                  color={isCurrentUser ? "#FF6B35" : "#F59E0B"}
                  className="mr-1"
                />
                <Text className={`text-sm ${isCurrentUser ? "text-primary font-semibold" : "text-gray-600 dark:text-gray-300"}`}>
                  {item.highScore % 1 !== 0
                    ? (Math.round(item.highScore * 10) / 10)
                    : (item.highScore || 0)}{" "}
                  pts
                </Text>
              </View>
              <View className="flex-row items-center mt-0.5">
                <FontAwesome
                  name="clock-o"
                  size={12}
                  color={isCurrentUser ? "#FF6B35" : isDark ? "#9CA3AF" : "#9CA3AF"}
                  className="mr-1"
                />
                <Text className={`text-xs ${isCurrentUser ? "text-primary" : "text-gray-400 dark:text-gray-400"}`}>
                  {formatTime(item.highScoreTime)}
                </Text>
              </View>
            </View>
          </View>

          <View className="ml-2">
            {getMedalIcon(item.rank)}
            {isCurrentUser && !getMedalIcon(item.rank) && (
              <FontAwesome name="star" size={16} color="#FF6B35" />
            )}
          </View>
        </View>

        {showFeedbackSection && renderFeedbackSection()}
      </>
    );
  };

  const renderHeader = () => (
    <LinearGradient
      colors={isDark ? ["#1A1A2E", "#25253A"] : ["#F05A2A", "#E04010"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={{ overflow: "hidden", marginTop: 20 }}
    >
      <View className="px-4 py-4">
        <View className="flex-row justify-center items-center gap-2">
          <Image
            source={require("../../assets/icons/leaderboard.png")}
            style={{ width: 24, height: 24 }}
            tintColor={isDark ? "#F05A2A" : "#FFFFFF"}
          />
          <Text className="text-white text-3xl font-black">Leaderboard</Text>
        </View>
      </View>
    </LinearGradient>
  );

  const renderEmptyState = () => (
    <View className="flex-1 justify-center items-center py-8">
      <FontAwesome name="trophy" size={48} color={isDark ? "#6B7280" : "#D1D5DB"} />
      <Text className="text-gray-500 dark:text-gray-400 text-lg font-medium mt-4">
        No rankings available yet
      </Text>
      <Text className="text-gray-400 dark:text-gray-500 text-sm mt-2 text-center px-4">
        Start playing quizzes to see your ranking on the leaderboard
      </Text>
    </View>
  );

  return (
    <View className="flex-1 bg-white dark:bg-dark-bg">
      {loading ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#F05A2A" />
          <Text className="text-gray-600 dark:text-gray-300 text-base mt-4">Opening Leaderboard...</Text>
        </View>
      ) : (
        <View className="flex-1">
          {renderHeader()}
          <View className="p-4 flex-1">
            <View className="flex-1 py-4 border border-black dark:border-dark-border rounded-2xl">
              {quizMasters.length > 0 ? (
                <FlatList
                  data={quizMasters}
                  renderItem={renderQuizMaster}
                  keyExtractor={(item) => item.id}
                  refreshControl={
                    <RefreshControl
                      refreshing={refreshing}
                      onRefresh={onRefresh}
                      tintColor="#F97316"
                      colors={["#F97316"]}
                      progressBackgroundColor={isDark ? "#25253A" : "#ffffff"}
                    />
                  }
                  ListHeaderComponent={() => (
                    <View className="flex flex-row items-center gap-1 justify-center pb-4 border-b border-black dark:border-dark-border mb-4">
                      <Image
                        source={require("../../assets/icons/ribbon-badge.png")}
                        style={{ width: 28, height: 28 }}
                        tintColor={"#FF6B35"}
                      />
                      <Text className="font-black text-center text-3xl text-custom-purple dark:text-[#B84C8A]">
                        Top Quiz Masters
                      </Text>
                    </View>
                  )}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{ paddingBottom: 20 }}
                />
              ) : (
                <View className="flex-1">
                  <View className="flex flex-row items-center gap-1 justify-center pb-4 border-b border-black dark:border-dark-border mb-4">
                    <Image
                      source={require("../../assets/icons/ribbon-badge.png")}
                      style={{ width: 28, height: 28 }}
                      tintColor={"#FF6B35"}
                    />
                    <Text className="font-black text-center text-3xl text-custom-purple dark:text-[#B84C8A]">
                      Top Quiz Masters
                    </Text>
                  </View>
                  {renderEmptyState()}
                </View>
              )}
            </View>
          </View>
        </View>
      )}
    </View>
  );
}
