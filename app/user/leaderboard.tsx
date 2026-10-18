// app/user/leaderboard.tsx
import { DataManager } from "@/utils/DataManager";
import { API_URL } from "@/utils/apiConfig";
import { FontAwesome } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  RefreshControl,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import UserListenerService from "../../utils/UserListenerService";
import { useTheme } from "../../contexts/ThemeContext";
import { auth, database } from "../../firebase/firebaseConfig";
import { get, ref, update } from "firebase/database";
import { useGuestMode } from "../../utils/GuestModeContext";

const avatarOptions = [
  { id: 0, source: require("../../assets/avatars/avatar1.jpg") },
  { id: 1, source: require("../../assets/avatars/avatar2.jpg") },
  { id: 2, source: require("../../assets/avatars/avatar3.jpg") },
  { id: 3, source: require("../../assets/avatars/avatar4.jpg") },
  { id: 4, source: require("../../assets/avatars/avatar5.jpg") },
  { id: 5, source: require("../../assets/avatars/avatar6.jpg") },
];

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
  const [userProfile, setUserProfile] = useState<{
    fullName?: string;
    username?: string;
    avatar?: number;
  }>({});

  useEffect(() => {
    // Load local user profile so current user name and avatar are always available
    const cached = UserListenerService.getInstance().getLastData() || DataManager.getUserData();
    if (cached) {
      setUserProfile({
        fullName: cached.fullName || auth.currentUser?.displayName || undefined,
        username: cached.username || undefined,
        avatar: typeof cached.avatar === "number" ? cached.avatar : 0,
      });
    } else {
      AsyncStorage.getItem("userData").then((stored) => {
        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            setUserProfile({
              fullName: parsed.fullName || auth.currentUser?.displayName || undefined,
              username: parsed.username || undefined,
              avatar: typeof parsed.avatar === "number" ? parsed.avatar : 0,
            });
          } catch {}
        }
      });
    }
  }, [currentUserId]);

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentFeedbackIndex((prev) => (prev + 1) % feedbacks.length);
    }, 10000);
    return () => clearInterval(interval);
  }, [feedbacks.length]);
  useEffect(() => {
    if (!currentUserId) return;
    const unsubscribe = UserListenerService.getInstance().subscribe((data) => {
      if (!data || typeof data.highScore !== 'number') return;
      // When a new or first-time high score is detected, bust cache and immediately refresh & re-rank
      setLastFetchTime(0);
      fetchLeaderboard(true);
    });
    return () => unsubscribe();
  }, [currentUserId]);

  // Automatically refresh when user navigates/switches to the Leaderboard tab
  useFocusEffect(
    useCallback(() => {
      if (currentUserId) {
        fetchLeaderboard();
      }
    }, [currentUserId])
  );

  const fetchLeaderboard = async (forceRefresh: boolean = false) => {
    try {
      const now = Date.now();
      const localCachedScore = UserListenerService.getInstance().getLastData()?.highScore;
      const userInCache = cachedData?.find((u) => u.id === currentUserId || u.id === auth.currentUser?.uid);
      const isNewHighScore = typeof localCachedScore === 'number' && localCachedScore > 0 && (!userInCache || userInCache.highScore !== localCachedScore);

      if (!forceRefresh && !isNewHighScore && cachedData && now - lastFetchTime < CACHE_DURATION) {
        setQuizMasters(cachedData);
        setLoading(false);
        return;
      }

      // Show cached data immediately while refreshing in background so user sees zero flicker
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
      const localCachedData = UserListenerService.getInstance().getLastData() || DataManager.getUserData();
      const topUsers: LeaderboardUser[] = data.leaderboard.map((entry) => {
        const isCurrent = entry.userId === currentUserId || (auth.currentUser?.uid && entry.userId === auth.currentUser.uid);
        if (isCurrent) {
          const realScore = typeof localCachedData?.highScore === "number" && localCachedData.highScore > 0
            ? localCachedData.highScore
            : entry.highScore;
          return {
            id: entry.userId,
            username: entry.username,
            highScore: realScore,
            highScoreTime: entry.highScoreTime,
            fullName: entry.fullName,
            rank: entry.rank,
          };
        }
        return {
          id: entry.userId,
          username: entry.username,
          highScore: entry.highScore,
          highScoreTime: entry.highScoreTime,
          fullName: entry.fullName,
          rank: entry.rank,
        };
      });

      const currentUserUid = data.currentUser?.userId || currentUserId || auth.currentUser?.uid;
      let finalLeaderboard: LeaderboardUser[] = [...topUsers];

      // Append or merge current user with their true rank
      if (currentUserUid && !isGuest) {
        const localCached = UserListenerService.getInstance().getLastData() || DataManager.getUserData();
        const fallbackName = localCached?.fullName || userProfile.fullName || auth.currentUser?.displayName || "You";
        const fallbackUsername = localCached?.username || userProfile.username || "You";

        const resolvedFullName = (data.currentUser?.fullName && data.currentUser.fullName !== "Unknown")
          ? data.currentUser.fullName
          : fallbackName;
        const resolvedUsername = (data.currentUser?.username && data.currentUser.username !== "Unknown")
          ? data.currentUser.username
          : fallbackUsername;

        // Ensure real highScore is always used from user stats (ground truth)
        let resolvedScore = 0;
        let resolvedTime = 0;

        // 1. Check local cache from UserListenerService
        if (typeof localCached?.highScore === "number" && localCached.highScore > 0) {
          resolvedScore = localCached.highScore;
          resolvedTime = typeof localCached?.highScoreTime === "number" ? localCached.highScoreTime : 0;
        }

        // 2. Fetch via UserListenerService if not available in immediate cache
        if (resolvedScore === 0 && currentUserUid) {
          try {
            const freshData = await UserListenerService.getInstance().getData(currentUserUid);
            if (typeof freshData?.highScore === "number" && freshData.highScore > 0) {
              resolvedScore = freshData.highScore;
              resolvedTime = typeof freshData?.highScoreTime === "number" ? freshData.highScoreTime : 0;
            }
          } catch {}
        }

        // 3. If still 0, check AsyncStorage userData
        if (resolvedScore === 0) {
          try {
            const rawStored = await AsyncStorage.getItem("userData");
            if (rawStored) {
              const parsed = JSON.parse(rawStored);
              if (typeof parsed?.highScore === "number" && parsed.highScore > 0) {
                resolvedScore = parsed.highScore;
              }
              if (typeof parsed?.highScoreTime === "number" && parsed.highScoreTime > 0 && resolvedTime === 0) {
                resolvedTime = parsed.highScoreTime;
              }
            }
          } catch {}
        }

        // 4. Last resort: server currentUser response
        if (resolvedScore === 0 && typeof data.currentUser?.highScore === "number" && data.currentUser.highScore > 0) {
          resolvedScore = data.currentUser.highScore;
          resolvedTime = typeof data.currentUser?.highScoreTime === "number" ? data.currentUser.highScoreTime : 0;
        }

        // Only sync to Firebase /leaderboard if score is genuinely new/higher, avoiding redundant writes on every view
        const serverScore = data.currentUser?.highScore || 0;
        const serverTime = data.currentUser?.highScoreTime || 0;
        const isBetterScore = resolvedScore > serverScore || (resolvedScore === serverScore && resolvedTime < serverTime && resolvedTime > 0);
        if (resolvedScore > 0 && currentUserUid && (isBetterScore || !data.currentUser)) {
          update(ref(database, `leaderboard/${currentUserUid}`), {
            username: resolvedUsername,
            fullName: resolvedFullName,
            highScore: resolvedScore,
            highScoreTime: resolvedTime,
          }).catch(() => {});
        }

        // Dynamically compute true rank against topUsers
        if (resolvedScore > 0) {
          // Combine topUsers (excluding current user) with current user
          const otherUsers = topUsers.filter((u) => u.id !== currentUserUid);
          const combined = [
            ...otherUsers,
            {
              id: currentUserUid,
              username: resolvedUsername,
              highScore: resolvedScore,
              highScoreTime: resolvedTime,
              fullName: resolvedFullName,
              rank: 0,
            },
          ];

          // Sort descending by score, ascending by time
          combined.sort((a, b) => {
            if (b.highScore !== a.highScore) return b.highScore - a.highScore;
            if (a.highScoreTime > 0 && b.highScoreTime > 0) return a.highScoreTime - b.highScoreTime;
            return 0;
          });

          // Re-calculate ranks
          const rankedCombined = combined.map((item, idx) => ({ ...item, rank: idx + 1 }));
          const currentUserEntry = rankedCombined.find((u) => u.id === currentUserUid);

          if (currentUserEntry && currentUserEntry.rank <= 10) {
            // User rightfully ranks within Top 10!
            finalLeaderboard = rankedCombined.slice(0, 10);
          } else {
            // User is outside Top 10
            const top10 = rankedCombined.filter((u) => u.id !== currentUserUid).slice(0, 10).map((u, i) => ({ ...u, rank: i + 1 }));
            const displayRank = (data.currentUser?.rank && data.currentUser.rank > 10)
              ? data.currentUser.rank
              : (currentUserEntry?.rank || 11);
            finalLeaderboard = [
              ...top10,
              {
                id: currentUserUid,
                username: resolvedUsername,
                highScore: resolvedScore,
                highScoreTime: resolvedTime,
                fullName: resolvedFullName,
                rank: displayRank,
              },
            ];
          }
        }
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

          <View className="w-[38px] h-[38px] rounded-full bg-surface-alt dark:bg-dark-elevated justify-center items-center mr-[12px] overflow-hidden">
            {isCurrentUser && userProfile.avatar !== undefined && avatarOptions[userProfile.avatar] ? (
              <Image
                source={avatarOptions[userProfile.avatar].source}
                style={{ width: 38, height: 38, borderRadius: 19 }}
              />
            ) : (
              <FontAwesome
                name="user"
                size={18}
                color={isDark ? "#F0F2F4" : "#7A818C"}
              />
            )}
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
              {(() => {
                if (isCurrentUser) {
                  const name = (item.fullName && item.fullName !== "Unknown")
                    ? item.fullName
                    : (userProfile.fullName || auth.currentUser?.displayName || "You");
                  return name.toLowerCase() === "you" ? "You" : `${name} (You)`;
                }
                return (!item.fullName || item.fullName === "Unknown")
                  ? (item.username && item.username !== "Unknown" ? item.username : "Quiz Master")
                  : item.fullName;
              })()}
            </Text>

            <View className="flex-row items-center mt-0.5">
              <FontAwesome name="star" size={12} color="#F5B400" />
              <Text className="text-base ml-[5px] font-normal text-text-secondary dark:text-dark-text-secondary">
                {item.highScore % 1 !== 0
                  ? Math.round(item.highScore * 10) / 10
                  : item.highScore || 0}{" "}
                HS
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
