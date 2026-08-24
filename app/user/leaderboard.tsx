// app/user/leaderboard.tsx
import { DataManager } from "@/utils/DataManager";
import { API_URL } from "@/utils/apiConfig";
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
import { useTheme } from "../../contexts/ThemeContext";
import { auth } from "../../firebase/firebaseConfig";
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
  // Valid quiz durations are max 2 hours (7,200,000 ms).
  // Legacy data stored Unix timestamps (~1.7 billion ms) — treat anything > 2h as invalid.
  if (milliseconds > 7200000) return "—";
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
        <View className="bg-surface-alt dark:bg-dark-elevated rounded-xl p-4 border border-border-warm dark:border-dark-border">
          <View className="bg-background dark:bg-dark-bg rounded-lg p-3 mb-3">
            <Text className="text-text-secondary dark:text-dark-text-secondary text-sm leading-5 italic">
              "{currentFeedback.message}"
            </Text>
          </View>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center">
              <View className="bg-[#F4F4F5] dark:bg-[#151D27] rounded-full w-8 h-8 items-center justify-center mr-2">
                <FontAwesome name="user" size={14} color={isDark ? "#D8B4FE" : "#4B155F"} />
              </View>
              <Text className="text-sm font-bold text-text-primary dark:text-dark-text-primary">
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
        case 1:
          return <FontAwesome name="trophy" size={21} color="#FFD21F" />;
        case 2:
          return <FontAwesome name="trophy" size={20} color="#D4D7DC" />;
        case 3:
          return <FontAwesome name="trophy" size={19} color="#D9792B" />;
        default:
          return <FontAwesome name="trophy" size={18} color="#FF9B67" />;
      }
    };

    return (
      <>
        {showSeparator && (
          <View className="mx-[22px] my-[13px] flex-row items-center">
            <View className="flex-1 h-px bg-border-warm dark:bg-dark-divider" />
            <Text className="mx-3 text-text-muted dark:text-dark-text-muted text-[13px] font-bold">
              Your Rank
            </Text>
            <View className="flex-1 h-px bg-border-warm dark:bg-dark-divider" />
          </View>
        )}

        <View
          className={`min-h-[88px] flex-row items-center px-[16px] py-[12px] border-b ${
            isCurrentUser
              ? "bg-primary/5 dark:bg-primary/10 border-l-4 border-l-primary"
              : "bg-surface dark:bg-dark-bg"
          } border-border-warm dark:border-dark-divider`}
        >
          <View className={`w-[38px] h-[38px] rounded-[12px] justify-center items-center mr-[12px] shadow-md ${
            isCurrentUser ? "bg-[#FF5A1F]" : "bg-[#F4F4F5] dark:bg-[#151D27]"
          }`}>
            <Text className={`text-xl font-bold ${isCurrentUser ? "text-white" : "text-[#4B155F] dark:text-[#D8B4FE]"}`}>{item.rank}</Text>
          </View>

          <View className="w-[38px] h-[38px] rounded-full bg-surface-alt dark:bg-dark-elevated justify-center items-center mr-[12px]">
            <FontAwesome
              name="user"
              size={18}
              color={isDark ? "#F0F2F4" : "#7A818C"}
            />
          </View>

          <View className="flex-1 min-w-0">
            <Text
              numberOfLines={1}
              className={`text-xl leading-[20px] font-semibold tracking-tight mb-[2px] ${
                isCurrentUser
                  ? "text-primary"
                  : "text-text-primary dark:text-dark-text-primary"
              }`}
            >
              {isCurrentUser ? `${item.fullName} (You)` : item.fullName}
            </Text>

            <View className="flex-row items-center mt-0.5">
              <FontAwesome name="star" size={12} color="#F5B400" />
              <Text className="text-base ml-[5px] font-normal text-text-secondary dark:text-dark-text-secondary">
                {item.highScore % 1 !== 0
                  ? Math.round(item.highScore * 10) / 10
                  : item.highScore || 0}{" "}
                pts
              </Text>
            </View>

            {item.highScoreTime > 0 && item.highScoreTime <= 7200000 && (
              <View className="flex-row items-center mt-0.5">
                <FontAwesome
                  name="clock-o"
                  size={12}
                  color={isDark ? "#D5D8DC" : "#777D85"}
                />
                <Text className="text-sm leading-[16px] ml-[5px] font-normal text-text-muted dark:text-dark-text-muted">
                  {formatTime(item.highScoreTime)}
                </Text>
              </View>
            )}
          </View>

          <View className="w-[40px] h-[40px] rounded-full border border-border-warm dark:border-dark-border bg-surface dark:bg-dark-bg justify-center items-center ml-2 shadow-sm">
            {getMedalIcon(item.rank)}
          </View>
        </View>

        {showFeedbackSection && renderFeedbackSection()}
      </>
    );
  };

  const renderHeader = () => (
    <LinearGradient
      colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={{ overflow: "hidden", marginTop: 16, marginHorizontal: 4, borderRadius: 17 }}
      className="h-[72px] shadow-lg"
    >
      <View className="flex-1 px-5 flex-row justify-center items-center">
        <View className="w-[46px] h-[46px] rounded-full bg-white/15 border border-white/30 justify-center items-center mr-3">
          <Image
            source={require("../../assets/icons/leaderboard.png")}
            style={{ width: 30, height: 30 }}
            tintColor="#FFFFFF"
          />
        </View>
        <Text className="text-white text-2xl leading-[32px] font-black tracking-tight">
          Leaderboard
        </Text>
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
    <View className="flex-1 bg-background dark:bg-dark-bg">
      {loading ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#F05A2A" />
          <Text className="text-gray-600 dark:text-gray-300 text-base mt-4">Opening Leaderboard...</Text>
        </View>
      ) : (
        <View className="flex-1">
          {renderHeader()}
          <View className="p-4 flex-1">
            <View className="flex-1 border border-border-warm dark:border-dark-border rounded-[21px] bg-surface dark:bg-dark-bg overflow-hidden shadow-lg">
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
                      progressBackgroundColor={isDark ? "#111820" : "#ffffff"}
                    />
                  }
                  ListHeaderComponent={() => (
                    <View className="h-[72px] px-[16px] py-[14px] flex-row items-center justify-center border-b border-border-warm dark:border-dark-divider relative">
                      <Image
                        source={require("../../assets/icons/ribbon-badge.png")}
                        style={{ width: 28, height: 28 }}
                        tintColor={"#FF5A16"}
                      />
                      <Text className="font-black text-center text-3xl leading-[28px] tracking-tight ml-2 text-custom-purple dark:text-dark-text-primary">
                        Top Quiz Masters
                      </Text>
                    </View>
                  )}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{ paddingBottom: 20 }}
                />
              ) : (
                <View className="flex-1">
                  <View className="h-[72px] px-[16px] py-[14px] flex-row items-center justify-center border-b border-border-warm dark:border-dark-divider relative">
                    <Image
                      source={require("../../assets/icons/ribbon-badge.png")}
                      style={{ width: 28, height: 28 }}
                      tintColor={"#FF5A16"}
                    />
                    <Text className="font-black text-center text-3xl leading-[28px] tracking-tight ml-2 text-custom-purple dark:text-dark-text-primary">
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
