import { FontAwesome } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import { auth } from "../../firebase/firebaseConfig";
import { useAds } from "../../utils/adContext";
import { adService } from "../../utils/adService";
import type { MaxQuestions } from "../../utils/practiceDifficulty";
import { TOPICS_CACHE_KEY, TOPICS_CACHE_TIME_KEY } from "../../utils/practiceTopicCache";
import { checkPremiumStatus } from "../../utils/subscriptionUtils";

// ─── Types ────────────────────────────────────────────────────────────────────

interface PracticeTopic {
  id: string;
  name: string;
  symbol: string;
  description?: string;
  order: number;
  enabled: boolean;
  lockType: "free" | "ad" | "subscription";
  lockIcon?: string;
  maxQuestions?: MaxQuestions;
}

// ─── Cache config ─────────────────────────────────────────────────────────────

const TOPICS_CACHE_DURATION = 24 * 60 * 60 * 1000;

// ─── Topic descriptions ───────────────────────────────────────────────────────

const TOPIC_DESCRIPTIONS: Record<string, string> = {
  addition: "Build strong basics with quick practice.",
  subtraction: "Master negatives with speed.",
  multiplication: "Learn tricks for faster calculation.",
  division: "Solve with accuracy and confidence.",
  square: "Quick methods for perfect squares.",
  cube: "Master cube calculations.",
  percentage: "Speed up percentage math.",
  simplification: "Simplify complex expressions fast.",
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function PracticeModeSelection() {
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();

  const [topics, setTopics] = useState<PracticeTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [userHasPremium, setUserHasPremium] = useState(false);
  const [adLoading, setAdLoading] = useState<string | null>(null);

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

  const loadTopics = async () => {
    let staleCache: string | null = null;
    try {
      setLoading(true);
      const [cachedTopics, cachedTime] = await Promise.all([
        AsyncStorage.getItem(TOPICS_CACHE_KEY),
        AsyncStorage.getItem(TOPICS_CACHE_TIME_KEY),
      ]);
      staleCache = cachedTopics;
      if (cachedTopics && cachedTime) {
        const age = Date.now() - parseInt(cachedTime, 10);
        if (age < TOPICS_CACHE_DURATION) {
          setTopics(JSON.parse(cachedTopics));
          setLoading(false);
          return;
        }
      }
      const { contentApi } = await import("../../utils/contentApi");
      const data = await contentApi.getPracticeTopics();
      if (data) {
        const topicsList: PracticeTopic[] = Object.entries(data)
          .map(([id, topicData]: [string, any]) => ({
            id,
            name: topicData.name,
            symbol: topicData.symbol,
            description: topicData.description,
            order: topicData.order ?? 0,
            enabled: topicData.enabled !== false,
            lockType: topicData.lockType ?? "free",
            lockIcon: topicData.lockIcon,
            maxQuestions: topicData.maxQuestions,
          }))
          .filter((t) => t.enabled)
          .sort((a, b) => a.order - b.order);
        setTopics(topicsList);
        AsyncStorage.setItem(TOPICS_CACHE_KEY, JSON.stringify(topicsList)).catch(() => {});
        AsyncStorage.setItem(TOPICS_CACHE_TIME_KEY, Date.now().toString()).catch(() => {});
      }
    } catch (error) {
      if (staleCache) {
        setTopics(JSON.parse(staleCache));
      } else {
        Alert.alert("Error", "Failed to load topics. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const navigateToTopic = (topic: PracticeTopic) => {
    router.push({
      pathname: "/user/practice-time-level-selection",
      params: { topicId: topic.id, topicName: topic.name, topicSymbol: topic.symbol },
    });
  };

  const handleTopicPress = async (topic: PracticeTopic) => {
    if (userHasPremium) { navigateToTopic(topic); return; }
    if (topic.lockType === "subscription") {
      Alert.alert("Premium Topic", `"${topic.name}" requires a premium subscription.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Subscribe Now", onPress: () => router.push("/user/subscription") },
      ]);
      return;
    }
    if (topic.lockType === "ad") {
      if (!showAds) { navigateToTopic(topic); return; }
      Alert.alert("Watch Ad to Unlock", `Watch a short ad to unlock "${topic.name}".`, [
        { text: "Cancel", style: "cancel" },
        {
          text: "Watch Ad",
          onPress: async () => {
            setAdLoading(topic.id);
            try {
              await adService.showRewardedAd({
                onAdRewarded: () => { setAdLoading(null); navigateToTopic(topic); },
                onAdError: () => { setAdLoading(null); Alert.alert("Ad Not Available", "No ad available. Try again later."); },
                onAdClosed: () => { setAdLoading(null); },
              });
            } catch (error) {
              setAdLoading(null);
              Alert.alert("Error", "Could not load ad. Please try again.");
            }
          },
        },
      ]);
      return;
    }
    navigateToTopic(topic);
  };

  // ─── Loading state ──────────────────────────────────────────────────────────

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-background dark:bg-dark-bg">
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#080D14" : "#FFFFFF"} />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={"#FF5A1F"} />
          <Text className="text-text-muted dark:text-dark-text-muted mt-4 text-sm">Opening topics...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ─── Main render ─────────────────────────────────────────────────────────────

  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-dark-bg">
      <StatusBar barStyle="light-content" backgroundColor={isDark ? "#080D14" : "#FF5A1F"} />

      {/* Header Gradient */}
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
        className="h-[88px]"
      >
        <View className="flex-1 flex-row items-center px-5">
          <View className="w-[50px] h-[50px] rounded-full bg-white/15 border border-white/30 items-center justify-center mr-3">
            <Image
              source={require("../../assets/icons/target.png")}
              style={{ width: 26, height: 26 }}
              tintColor="#FFFFFF"
            />
          </View>
          <View>
            <Text className="text-white text-2xl font-bold tracking-tight">Practice Mode</Text>
            <Text className="text-white/80 text-sm font-Regular mt-0.5">Sharpen your skills.{"\n"}Boost your speed.</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        <View className="px-4 pt-6 pb-8">

          {/* Choose Topic Divider */}
          <View className="flex-row items-center mb-5">
            <View className="flex-1 h-[2px] bg-primary/40 dark:bg-primary/30 rounded-full" />
            <View className="mx-3 bg-primary rounded-full px-5 py-2">
              <Text className="text-white text-lg font-bold">Choose Topic</Text>
            </View>
            <View className="flex-1 h-[2px] bg-primary/40 dark:bg-primary/30 rounded-full" />
          </View>

          {/* Topic Cards */}
          <View className="gap-3">
            {topics.map((topic) => {
              const isLocked =
                (topic.lockType === "subscription" && !userHasPremium) ||
                (topic.lockType === "ad" && !userHasPremium && showAds);
              const isPremium = topic.lockType === "subscription" && !userHasPremium;
              const isThisLoading = adLoading === topic.id;
              const description = topic.description || TOPIC_DESCRIPTIONS[topic.id.toLowerCase()] || "";

              return (
                <TouchableOpacity
                  key={topic.id}
                  onPress={() => handleTopicPress(topic)}
                  activeOpacity={0.7}
                  disabled={isThisLoading}
                  className="flex-row items-center bg-surface dark:bg-dark-surface rounded-2xl px-4 py-3 border border-border-warm dark:border-dark-border"
                  style={{
                    shadowColor: "#000",
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: isDark ? 0.3 : 0.08,
                    shadowRadius: 6,
                    elevation: 3,
                  }}
                >
                  {/* Icon Circle */}
                  <View
                    className={`w-[42px] h-[42px] rounded-full items-center justify-center ${
                      isLocked ? "bg-accent-purple" : "bg-primary"
                    }`}
                  >
                    {isThisLoading ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <Text className="text-white text-2xl font-bold">
                        {isLocked && topic.lockType === "subscription"
                          ? "🔒"
                          : topic.symbol}
                      </Text>
                    )}
                  </View>

                  {/* Text Content */}
                  <View className="flex-1 ml-3 min-w-0">
                    <View className="flex-row items-center flex-wrap">
                      <Text
                        numberOfLines={1}
                        className={`text-xl font-semibold mr-2 ${
                          isLocked
                            ? "text-text-muted dark:text-dark-text-muted"
                            : "text-text-primary dark:text-dark-text-primary"
                        }`}
                      >
                        {topic.name}
                      </Text>
                      {isPremium && (
                        <View className="flex-row items-center bg-primary rounded-full px-2.5 py-0.5">
                          <Text className="text-[8px] mr-0.5">👑</Text>
                          <Text className="text-white text-[8px] font-bold">PREMIUM</Text>
                        </View>
                      )}
                    </View>
                    {description ? (
                      <Text
                        numberOfLines={2}
                        className="text-[12px] text-text-secondary dark:text-dark-text-secondary mt-0.5 leading-[16px]"
                      >
                        {description}
                      </Text>
                    ) : null}
                  </View>

                  {/* Chevron with circle background */}
                  <View
                    className={`w-[34px] h-[34px] rounded-full items-center justify-center ml-2 ${
                      isLocked
                        ? "bg-accent-purple/10 dark:bg-accent-purple/20"
                        : "bg-primary/10 dark:bg-primary/20"
                    }`}
                  >
                    <FontAwesome
                      name="chevron-right"
                      size={12}
                      color={isLocked
                        ? (isDark ? "#D8B4FE" : "#4B155F")
                        : (isDark ? "#FF6A00" : "#FF5A1F")
                      }
                    />
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Empty state */}
          {topics.length === 0 && (
            <View className="items-center justify-center py-16">
              <FontAwesome name="book" size={40} color={isDark ? "#858C96" : "#858A91"} />
              <Text className="text-text-muted dark:text-dark-text-muted text-center mt-4 text-sm">
                No topics available yet. Check back later!
              </Text>
            </View>
          )}

        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
