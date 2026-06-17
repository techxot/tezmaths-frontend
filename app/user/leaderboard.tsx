// app/user/leaderboard.tsx -= new version
import { FontAwesome } from "@expo/vector-icons";
import { get, limitToLast, orderByChild, query, ref } from "firebase/database";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  ImageBackground,
  RefreshControl,
  Text,
  View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { DataManager } from "@/utils/DataManager";

interface FirebaseUser {
  username?: string;
  highScore?: number;
  highScoreTime?: number;
  fullName?: string;
  email?: string;
}

interface LeaderboardUser {
  id: string;
  username: string;
  highScore: number;
  highScoreTime: number;
  fullName: string;
  email: string;
  rank: number;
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

const formatNumber = (num: number): string => {
  if (num >= 1000000) {
    return (num / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
  }
  if (num >= 1000) {
    return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return num.toString();
};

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
  const currentUserId = auth.currentUser?.uid;
  const [quizMasters, setQuizMasters] = useState<LeaderboardUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [currentFeedbackIndex, setCurrentFeedbackIndex] = useState(0);
  const [cachedData, setCachedData] = useState<LeaderboardUser[] | null>(null);
  const [lastFetchTime, setLastFetchTime] = useState<number>(0);

  const CACHE_DURATION = 10 * 60 * 1000;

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
        setQuizMasters(cachedData); // instant display of old data
        setLoading(false);           // no spinner - data already visible
      } else {
        setLoading(true);            // only show spinner if truly empty
      }

      const topUsersRef = query(
        ref(database, "users"),
        orderByChild("highScore"),
        limitToLast(1000)
      );

      const snapshot = await get(topUsersRef);

      if (snapshot.exists()) {
        const firebaseData = snapshot.val() as Record<string, FirebaseUser>;

        const allUsers = Object.entries(firebaseData)
          .map(([id, user]): LeaderboardUser => ({
            id,
            username: user.username || "Unknown",
            highScore: user.highScore ?? 0,
            highScoreTime: user.highScoreTime ?? 0,
            fullName: user.fullName || "Unknown",
            email: user.email || "",
            rank: 0,
          }))
          .filter(
            (user) =>
              user.email !== "tezmaths@admin.com" &&
              user.username.toLowerCase() !== "admin"
          )
          .sort((a, b) => {
            if (b.highScore !== a.highScore) return b.highScore - a.highScore; // primary: higher score wins
            if (a.highScoreTime > 0 && b.highScoreTime > 0) {
              return a.highScoreTime - b.highScoreTime; // tiebreaker: lower time wins
            }
            return 0;
          })
          .map((user, index) => ({ ...user, rank: index + 1 }));

        // Top 10 for display
        const topUsers = allUsers.slice(0, 10);

        let finalLeaderboard = [...topUsers];

        // Current user — attach with REAL rank from full list
        const isCurrentUserInTop = topUsers.some(u => u.id === currentUserId);

        if (!isCurrentUserInTop && currentUserId) {
          // Try finding in the already-fetched 1000 users first
          const currentUserEntry = allUsers.find(u => u.id === currentUserId);

          if (currentUserEntry) {

            finalLeaderboard.push(currentUserEntry);
          } else {

            const currentUserRef = ref(database, `users/${currentUserId}`);
            const currentUserSnap = await get(currentUserRef);

            if (currentUserSnap.exists()) {
              const userData = currentUserSnap.val() as FirebaseUser;
              const currentUserScore = userData.highScore ?? 0;

              // Count how many of the fetched 1000 users scored higher
              const estimatedRank =
                allUsers.filter(u => u.highScore > currentUserScore).length + 1;

              finalLeaderboard.push({
                id: currentUserId,
                username: userData.username || "Unknown",
                highScore: currentUserScore,
                highScoreTime: (userData as any).highScoreTime ?? 0,
                fullName: userData.fullName || "You",
                email: userData.email || "",
                rank: estimatedRank,
              });
            }
          }
        }

        setQuizMasters(finalLeaderboard);
        setCachedData(finalLeaderboard);
        setLastFetchTime(now);
        DataManager.setLeaderboardData(finalLeaderboard);
      } else {
        setQuizMasters([]);
      }
    } catch (error) {
      console.error("Failed to fetch leaderboard:", error);
      setQuizMasters([]);
    } finally {
      setLoading(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await fetchLeaderboard(true); // Force refresh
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
        <View className="bg-light-orange rounded-xl p-4 border border-primary/30">
          <View className="bg-white rounded-lg p-3 mb-3">
            <Text className="text-gray-700 text-sm leading-5 italic">
              "{currentFeedback.message}"
            </Text>
          </View>
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center">
              <View className="bg-primary/10 rounded-full w-8 h-8 items-center justify-center mr-2">
                <FontAwesome name="user" size={14} color="#FF6B35" />
              </View>
              <Text className="text-sm font-bold text-gray-800">
                {currentFeedback.name}
              </Text>
            </View>
            <View className="flex-row items-center">
              {feedbacks.map((_, index) => (
                <View
                  key={index}
                  className={`w-1.5 h-1.5 rounded-full mx-0.5 ${index === currentFeedbackIndex ? "bg-primary w-4" : "bg-gray-300"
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
            <View className="flex-1 h-px bg-gray-300" />
            <Text className="mx-3 text-gray-500 text-sm font-medium">Your Rank</Text>
            <View className="flex-1 h-px bg-gray-300" />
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
                color={isCurrentUser ? "#FF6B35" : "#6B7280"}
                className="mr-2"
              />
              <Text className={`text-base font-semibold ${isCurrentUser ? "text-primary" : "text-black"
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
                <Text className={`text-sm ${isCurrentUser ? "text-primary font-semibold" : "text-gray-600"}`}>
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
                  color={isCurrentUser ? "#FF6B35" : "#9CA3AF"}
                  className="mr-1"
                />
                <Text className={`text-xs ${isCurrentUser ? "text-primary" : "text-gray-400"}`}>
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
    <ImageBackground
      source={require("../../assets/gradient.jpg")}
      style={{ overflow: "hidden", marginTop: 20 }}
    >
      <View className="px-4 py-4">
        <View className="flex-row justify-center items-center gap-2">
          <Image
            source={require("../../assets/icons/leaderboard.png")}
            style={{ width: 24, height: 24 }}
            tintColor="#FF6B35"
          />
          <Text className="text-white text-3xl font-black">Leaderboard</Text>
        </View>
      </View>
    </ImageBackground>
  );

  const renderEmptyState = () => (
    <View className="flex-1 justify-center items-center py-8">
      <FontAwesome name="trophy" size={48} color="#D1D5DB" />
      <Text className="text-gray-500 text-lg font-medium mt-4">
        No rankings available yet
      </Text>
      <Text className="text-gray-400 text-sm mt-2 text-center px-4">
        Start playing quizzes to see your ranking on the leaderboard
      </Text>
    </View>
  );

  return (
    <View className="flex-1 bg-white">
      {loading ? (
        <View className="flex-1 justify-center items-center">
          <ActivityIndicator size="large" color="#F05A2A" />
          <Text className="text-gray-600 text-base mt-4">Opening Leaderboard...</Text>
        </View>
      ) : (
        <View className="flex-1">
          {renderHeader()}
          <View className="p-4 flex-1">
            <View className="flex-1 py-4 border border-black rounded-2xl">
              {quizMasters.length > 0 ? (
                <FlatList
                  data={quizMasters}
                  renderItem={renderQuizMaster}
                  keyExtractor={(item) => item.id}
                  refreshControl={
                    <RefreshControl
                      refreshing={refreshing}
                      onRefresh={onRefresh}
                      tintColor="#FF6B35"
                      colors={["#FF6B35"]}
                    />
                  }
                  ListHeaderComponent={() => (
                    <View className="flex flex-row items-center gap-1 justify-center pb-4 border-b border-black mb-4">
                      <Image
                        source={require("../../assets/icons/ribbon-badge.png")}
                        style={{ width: 28, height: 28 }}
                        tintColor={"#FF6B35"}
                      />
                      <Text className="font-black text-center text-3xl text-custom-purple">
                        Top Quiz Masters
                      </Text>
                    </View>
                  )}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={{ paddingBottom: 20 }}
                />
              ) : (
                <View className="flex-1">
                  <View className="flex flex-row items-center gap-1 justify-center pb-4 border-b border-black mb-4">
                    <Image
                      source={require("../../assets/icons/ribbon-badge.png")}
                      style={{ width: 28, height: 28 }}
                      tintColor={"#FF6B35"}
                    />
                    <Text className="font-black text-center text-3xl text-custom-purple">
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
