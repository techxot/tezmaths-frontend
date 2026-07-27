import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import { ref } from "firebase/database";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
  BackHandler,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { adService } from "../../utils/adService";
import * as FB from "../../utils/firebaseService";
import { checkPremiumStatus } from "../../utils/subscriptionUtils";
import { useAds } from "../../utils/adContext";
import { useTheme } from "../../contexts/ThemeContext";

// ─── Types ────────────────────────────────────────────────────────────────────

interface PracticeTopic {
  id: string;
  name: string;
  symbol: string;
  order: number;
  enabled: boolean;
  lockType: "free" | "ad" | "subscription";
  lockIcon?: string;
}

// ─── Cache config ─────────────────────────────────────────────────────────────

const TOPICS_CACHE_KEY = "practiceTopicsCache";
const TOPICS_CACHE_TIME_KEY = "practiceTopicsCacheTime";
const TOPICS_CACHE_DURATION = 24 * 60 * 60 * 1000; // 24 hours

// ─── Component ────────────────────────────────────────────────────────────────

export default function PracticeModeSelection() {
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();

  const [topics, setTopics] = useState<PracticeTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [userHasPremium, setUserHasPremium] = useState(false);
  const [adLoading, setAdLoading] = useState<string | null>(null); // topicId while ad loads

  useEffect(() => {
    loadTopics();
    checkUserPremium();
  }, []);

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        router.replace('/user/home');
        return true;
      };
      const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => subscription.remove();
    }, [router])
  );

  // ─── Premium check ──────────────────────────────────────────────────────────

  const checkUserPremium = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const isPremium = await checkPremiumStatus(user.uid);
      setUserHasPremium(isPremium);
    } catch (error) {
      console.error("Error checking premium status:", error);
    }
  };

  // ─── Load topics (with cache) ────────────────────────────────────────────────

  const loadTopics = async () => {
    let staleCache: string | null = null;
    try {
      setLoading(true);

      const [cachedTopics, cachedTime] = await Promise.all([
        AsyncStorage.getItem(TOPICS_CACHE_KEY),
        AsyncStorage.getItem(TOPICS_CACHE_TIME_KEY),
      ]);

      staleCache = cachedTopics; // save for catch fallback

      if (cachedTopics && cachedTime) {
        const age = Date.now() - parseInt(cachedTime, 10);
        if (age < TOPICS_CACHE_DURATION) {
          setTopics(JSON.parse(cachedTopics));
          setLoading(false);
          return;
        }
      }

      // Fetch from REST API (server-cached, zero Firebase bandwidth)
      const { contentApi } = await import("../../utils/contentApi");
      const data = await contentApi.getPracticeTopics();

      if (data) {
        const topicsList: PracticeTopic[] = Object.entries(data)
          .map(([id, topicData]: [string, any]) => ({
            id,
            name: topicData.name,
            symbol: topicData.symbol,
            order: topicData.order ?? 0,
            enabled: topicData.enabled !== false,
            lockType: topicData.lockType ?? "free",
            lockIcon: topicData.lockIcon,
          }))
          .filter((t) => t.enabled)
          .sort((a, b) => a.order - b.order);

        setTopics(topicsList);
        AsyncStorage.setItem(TOPICS_CACHE_KEY, JSON.stringify(topicsList)).catch(() => { });
        AsyncStorage.setItem(TOPICS_CACHE_TIME_KEY, Date.now().toString()).catch(() => { });
      }
      // empty node → valid, shows empty state UI — no error
    } catch (error) {
      if (staleCache) {
        // Silently fall back to stale cache — user won't notice
        setTopics(JSON.parse(staleCache));
      } else {
        Alert.alert("Error", "Failed to load topics. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  // ─── Navigate to topic ───────────────────────────────────────────────────────

  const navigateToTopic = (topic: PracticeTopic) => {
    router.push({
      pathname: "/user/practice-time-level-selection",
      params: {
        topicId: topic.id,
        topicName: topic.name,
        topicSymbol: topic.symbol,
      },
    });
  };

  // ─── Topic press handler ─────────────────────────────────────────────────────

  const handleTopicPress = async (topic: PracticeTopic) => {
    // Premium users bypass all locks
    if (userHasPremium) {
      navigateToTopic(topic);
      return;
    }

    if (topic.lockType === "subscription") {
      Alert.alert(
        "Premium Topic",
        `"${topic.name}" requires a premium subscription to unlock.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Subscribe Now",
            onPress: () => router.push("/user/subscription"),
          },
        ]
      );
      return;
    }

    if (topic.lockType === "ad") {
      if (!showAds) {
        navigateToTopic(topic);
        return;
      }
      Alert.alert(
        "Watch Ad to Unlock",
        `Watch a short ad to unlock "${topic.name}" practice mode.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Watch Ad",
            onPress: async () => {
              setAdLoading(topic.id);
              try {
                await adService.showRewardedAd({
                  onAdRewarded: () => {
                    // Ad fully watched — navigate
                    setAdLoading(null);
                    navigateToTopic(topic);
                  },
                  onAdError: () => {
                    setAdLoading(null);
                    Alert.alert(
                      "Ad Not Available",
                      "No ad is available right now. Please try again later.",
                      [{ text: "OK" }]
                    );
                  },
                  onAdClosed: () => {
                    setAdLoading(null);
                  },
                });
              } catch (error) {
                setAdLoading(null);
                console.error("Ad error:", error);
                Alert.alert("Error", "Could not load ad. Please try again.");
              }
            },
          },
        ]
      );
      return;
    }

    // Free topic
    navigateToTopic(topic);
  };

  // ─── Badge info helper ───────────────────────────────────────────────────────

  const getLockBadgeInfo = (topic: PracticeTopic) => {
    if (userHasPremium) return null;
    switch (topic.lockType) {
      case "subscription":
        return { text: "PREMIUM", color: "bg-custom-purple", icon: "👑" };
      case "ad":
        if (!showAds) return null;
        return { text: "AD", color: "bg-blue-500", icon: "📺" };
      default:
        return null;
    }
  };

  // ─── Loading screen ──────────────────────────────────────────────────────────

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-white dark:bg-dark-bg">
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#1A1A2E" : "#ffffff"} />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#F97316" />
          <Text className="text-gray-600 dark:text-gray-300 mt-4">Opening topics...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Main render ─────────────────────────────────────────────────────────────

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-dark-bg">
      <StatusBar barStyle="light-content" backgroundColor="#F97316" />

      {/* Header */}
      <LinearGradient
        colors={isDark ? ["#1A1A2E", "#25253A"] : ["#F05A2A", "#E04010"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginTop: 20 }}
      >
        <View className="px-4 py-4">
          <View className="flex-row justify-center items-center gap-2">
            <Image
              source={require("../../assets/icons/target.png")}
              style={{ width: 24, height: 24 }}
              tintColor={isDark ? "#F05A2A" : "#FFFFFF"}
            />
            <Text className="text-white text-3xl font-black">Practice Mode</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-6 py-8">

          {/* Choose Topic label */}
          <View className="mb-8">
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1, height: 2, backgroundColor: isDark ? '#374151' : 'black' }} />
              <Text className="text-white bg-orange-500 rounded-2xl px-4 py-2 text-lg font-bold text-center mx-3">
                Choose Topic
              </Text>
              <View style={{ flex: 1, height: 2, backgroundColor: isDark ? '#374151' : 'black' }} />
            </View>
          </View>

          {/* Topic list */}
          <View className="gap-6">
            {topics.map((topic) => {
              const isLocked =
                (topic.lockType === "subscription" && !userHasPremium) ||
                (topic.lockType === "ad" && !userHasPremium && showAds);
              const badgeInfo = getLockBadgeInfo(topic);
              const isThisLoading = adLoading === topic.id;

              return (
                <View key={topic.id} className="items-center">
                  <TouchableOpacity
                    className={`flex-row items-center w-full rounded-3xl p-4 border-2 ${isLocked
                      ? "border-gray-400 dark:border-gray-600 bg-gray-100 dark:bg-dark-surface"
                      : "border-orange-500 bg-light-orange dark:bg-dark-surface"
                      }`}
                    onPress={() => handleTopicPress(topic)}
                    activeOpacity={0.7}
                    disabled={isThisLoading}
                  >
                    {/* Symbol circle */}
                    <View
                      className={`w-14 h-14 rounded-full items-center justify-center ${isLocked ? "bg-gray-400" : "bg-orange-500"
                        }`}
                    >
                      {isThisLoading ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Text className="text-4xl font-bold text-white">
                          {isLocked && topic.lockType === "subscription"
                            ? topic.lockIcon || "🔒"
                            : topic.symbol}
                        </Text>
                      )}
                    </View>

                    {/* Topic name */}
                    <Text
                      className={`ml-4 text-2xl font-bold flex-1 ${isLocked ? "text-gray-600 dark:text-gray-400" : "text-custom-purple dark:text-gray-50"
                        }`}
                    >
                      {topic.name}
                    </Text>

                    {/* Lock badge */}
                    {badgeInfo && (
                      <View
                        className={`${badgeInfo.color} px-3 py-1 rounded-full flex-row items-center`}
                      >
                        <Text className="text-xs mr-1">{badgeInfo.icon}</Text>
                        <Text className="text-white text-xs font-bold">
                          {badgeInfo.text}
                        </Text>
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>

          {/* Empty state */}
          {topics.length === 0 && (
            <View className="items-center justify-center py-20">
              <Text className="text-gray-500 dark:text-gray-400 text-center">
                No topics available yet. Check back later!
              </Text>
            </View>
          )}

          {/* Info card: Watch ad to unlock */}
          {topics.some((t) => t.lockType === "ad") && !userHasPremium && showAds && (
            <View className="mt-8 bg-blue-50 dark:bg-dark-surface border-2 border-blue-500 dark:border-blue-400 rounded-2xl p-4">
              <View className="flex-row items-center mb-2">
                <Text className="text-2xl mr-2">📺</Text>
                <Text className="text-blue-900 dark:text-blue-200 text-base font-bold">
                  Watch Ads to Unlock
                </Text>
              </View>
              <Text className="text-blue-700 dark:text-blue-300 text-sm">
                Some topics require watching a short ad to unlock. Support us by
                watching ads or upgrade to premium!
              </Text>
            </View>
          )}

          {/* Info card: Premium topics */}
          {topics.some((t) => t.lockType === "subscription") && !userHasPremium && (
            <View className="mt-4 bg-purple-50 dark:bg-dark-surface border-2 border-custom-purple rounded-2xl p-4">
              <View className="flex-row items-center mb-2">
                <Text className="text-2xl mr-2">👑</Text>
                <Text className="text-custom-purple dark:text-purple-300 text-base font-bold">
                  Premium Topics Available
                </Text>
              </View>
              <Text className="text-custom-purple dark:text-purple-300 text-sm mb-3">
                Get unlimited access to all practice topics with a premium subscription.
              </Text>
              <TouchableOpacity
                onPress={() => router.push("/user/subscription")}
                className="bg-custom-purple rounded-xl py-3"
              >
                <Text className="text-white text-center font-bold">
                  View Premium Plans
                </Text>
              </TouchableOpacity>
            </View>
          )}

        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
