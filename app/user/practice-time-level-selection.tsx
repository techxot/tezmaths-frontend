import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator, Alert, BackHandler, Image, Modal, SafeAreaView, ScrollView, StatusBar, Text, TouchableOpacity, View
} from "react-native";
import { auth } from "../../firebase/firebaseConfig";
import { adService } from "../../utils/adService";
import { checkPremiumStatus } from "../../utils/subscriptionUtils";
import { useAds } from "../../utils/adContext";
import { useTheme } from "../../contexts/ThemeContext";
import { DEFAULT_DIFFICULTY, DIFFICULTIES, Difficulty, getDifficultyLabel, isDifficulty } from "../../utils/practiceDifficulty";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TimerDuration {
  id: string;
  value: number;
  label: string;
  lockType: "free" | "ad" | "premium";
  icon: string;
  enabled: boolean;
}

// ─── Cache config ─────────────────────────────────────────────────────────────

const DURATIONS_CACHE_KEY = "practiceTimerDurationsCache";
const DURATIONS_CACHE_TIME_KEY = "practiceTimerDurationsCacheTime";
const DURATIONS_CACHE_DURATION = 24 * 60 * 60 * 1000;

const DIFFICULTY_PREF_KEY = "practiceLastDifficulty";
const DEFAULT_DURATION_MINUTES = 20;

// ─── Component ────────────────────────────────────────────────────────────────

export default function PracticeTimeLevelSelection() {
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();
  const params = useLocalSearchParams();
  const { topicId, topicName, topicSymbol } = params as {
    topicId: string;
    topicName: string;
    topicSymbol: string;
  };

  const [durations, setDurations] = useState<TimerDuration[]>([]);
  const [selectedDuration, setSelectedDuration] = useState(DEFAULT_DURATION_MINUTES);
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty>(DEFAULT_DIFFICULTY);
  const [loading, setLoading] = useState(true);
  const [showDurationModal, setShowDurationModal] = useState(false);
  const [showDifficultyModal, setShowDifficultyModal] = useState(false);
  const [userHasPremium, setUserHasPremium] = useState(false);
  const [adLoadingId, setAdLoadingId] = useState<string | null>(null);

  // ─── Init ───────────────────────────────────────────────────────────────────

  useEffect(() => {
    // Neither call reads Firebase: one uses the cached app config, the other phone storage.
    Promise.all([
      loadTimerDurations(),
      AsyncStorage.getItem(DIFFICULTY_PREF_KEY)
        .then((v) => {
          if (isDifficulty(v)) setSelectedDifficulty(v);
        })
        .catch((error) => console.warn("Could not read the last difficulty:", error)),
    ]).finally(() => setLoading(false));
    checkUserPremium();
  }, []);

  useFocusEffect(useCallback(() => {
    const onBackPress = () => {
      router.replace('/user/practice-mode-selection');
      return true;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => subscription.remove();
  }, [router]));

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

  // ─── Load timer durations ────────────────────────────────────────────────────

  const loadTimerDurations = async () => {
    try {
      const cachedDurations = await AsyncStorage.getItem(DURATIONS_CACHE_KEY);
      const cachedTime = await AsyncStorage.getItem(DURATIONS_CACHE_TIME_KEY);

      if (cachedDurations && cachedTime) {
        const age = Date.now() - parseInt(cachedTime);
        if (age < DURATIONS_CACHE_DURATION) {
          const timersList = JSON.parse(cachedDurations);
          setDurations(timersList);
          if (timersList.length > 0) setSelectedDuration(timersList[0].value);
          return;
        }
      }

      // Fetch timer durations via REST API (server-cached, zero Firebase bandwidth)
      const { contentApi } = await import("../../utils/contentApi");
      const config = await contentApi.getAppConfig();
      const data = config?.practiceTimerDurations;

      if (data) {
        const timersList: TimerDuration[] = Object.entries(data)
          .map(([id, t]: [string, any]) => ({
            id,
            value: t.value || 0,
            label: t.label || "",
            lockType: t.lockType || "free",
            icon: t.icon || "",
            enabled: t.enabled !== false,
          }))
          .filter((timer) => timer.enabled)
          .sort((a, b) => a.value - b.value);

        setDurations(timersList);
        if (timersList.length > 0) setSelectedDuration(timersList[0].value);

        await AsyncStorage.setItem(DURATIONS_CACHE_KEY, JSON.stringify(timersList)).catch(() => { });
        await AsyncStorage.setItem(DURATIONS_CACHE_TIME_KEY, Date.now().toString()).catch(() => { });
      }
    } catch (error) {
      // Silently handle — storage full is non-critical, data loads from network
      console.warn("Timer durations cache error (non-critical):", error?.message || error);
    }
  };

  // ─── Duration select (with ad / premium gating) ──────────────────────────────

  const handleDurationSelect = async (duration: TimerDuration) => {
    // Premium users bypass everything
    if (userHasPremium) {
      setSelectedDuration(duration.value);
      setShowDurationModal(false);
      return;
    }

    // Subscription-locked timer
    if (duration.lockType === "premium") {
      Alert.alert(
        "Premium Feature",
        "This timer duration requires a premium subscription.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Subscribe", onPress: () => router.push("/user/subscription") },
        ]
      );
      return;
    }

    // Ad-locked timer
    if (duration.lockType === "ad") {
      if (!showAds) {
        setSelectedDuration(duration.value);
        setShowDurationModal(false);
        return;
      }
      setShowDurationModal(false);

      Alert.alert(
        "Watch Ad to Unlock",
        `Watch a short ad to use the ${duration.label} timer.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Watch Ad",
            onPress: async () => {
              setAdLoadingId(duration.id);
              try {
                await adService.showRewardedAd({
                  onAdRewarded: () => {
                    setAdLoadingId(null);
                    setSelectedDuration(duration.value);
                    Alert.alert(
                      "Timer Unlocked! 🎉",
                      `You can now practice with the ${duration.label} timer.`,
                      [{ text: "OK" }]
                    );
                  },
                  onAdError: () => {
                    setAdLoadingId(null);
                    Alert.alert(
                      "Ad Not Available",
                      "No ad is available right now. Please try again later.",
                      [{ text: "OK" }]
                    );
                  },
                  onAdClosed: () => {
                    // Closed before earning reward — silently reset
                    setAdLoadingId(null);
                  },
                });
              } catch (error) {
                setAdLoadingId(null);
                console.error("Ad error:", error);
                Alert.alert("Error", "Could not load ad. Please try again.");
              }
            },
          },
        ]
      );
      return;
    }

    // Free timer — select directly
    setSelectedDuration(duration.value);
    setShowDurationModal(false);
  };

  // ─── Difficulty select ───────────────────────────────────────────────────────

  const handleDifficultySelect = (difficulty: Difficulty) => {
    setSelectedDifficulty(difficulty);
    setShowDifficultyModal(false);
    AsyncStorage.setItem(DIFFICULTY_PREF_KEY, difficulty)
      .catch((error) => console.warn("Could not save the last difficulty:", error));
  };

  // ─── Continue ────────────────────────────────────────────────────────────────

  const handleContinue = () => {
    router.push({
      pathname: "/user/practice-session",
      params: {
        topicId,
        topicName,
        topicSymbol,
        duration: selectedDuration.toString(),
        difficulty: selectedDifficulty,
        reload: Date.now().toString(),
      },
    });
  };

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  const selectedDurationObj = durations.find((d) => d.value === selectedDuration);

  // ─── Loading screen ──────────────────────────────────────────────────────────

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-white dark:bg-dark-bg">
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#F97316" />
        </View>
      </SafeAreaView>
    );
  }

  // ─── Main render ─────────────────────────────────────────────────────────────

  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-dark-bg">
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={isDark ? "#080D14" : "#FFFDFB"} />

      {/* Header */}
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginHorizontal: 4, marginTop: 12, borderRadius: 17, height: 72 }}
      >
        <View className="flex-1 px-5 flex-row justify-center items-center">
          <Image
            source={require("../../assets/icons/target.png")}
            style={{ width: 24, height: 24 }}
            tintColor="#FFFFFF"
          />
          <Text className="text-white text-2xl font-black tracking-tight ml-2">Practice Mode</Text>
        </View>
      </LinearGradient>

      <ScrollView className="flex-1 bg-background dark:bg-dark-bg" showsVerticalScrollIndicator={false}>
        <View className="px-6 py-8">

          {/* Time Selection Section */}
          <View className="mb-8">
            <View className="items-center mb-4">
              <View className="w-20 h-20 rounded-full bg-primary items-center justify-center">
                <Image
                  source={require("../../assets/icons/clock.png")}
                  style={{ width: 40, height: 40 }}
                  tintColor="#FFFFFF"
                />
              </View>
            </View>

            <View className="items-center mb-4">
              <LinearGradient
                colors={isDark ? ["#F0441F", "#FF6A00"] : ["#F05A2A", "#E04010"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ overflow: "hidden", borderRadius: 999 }}
                className="px-6 py-3"
              >
                <Text className="text-white text-base font-bold">
                  Choose Practice Time
                </Text>
              </LinearGradient>
            </View>

            <TouchableOpacity
              onPress={() => setShowDurationModal(true)}
              className="bg-light-orange dark:bg-dark-elevated border-2 border-orange-500 dark:border-primary/40 rounded-2xl px-6 py-4 flex-row items-center justify-between"
            >
              <Text className="text-text-primary dark:text-dark-text-primary text-xl font-bold flex-1">
                {selectedDurationObj?.label || `${selectedDuration} Min`}
              </Text>
              <Text className="text-gray-400 text-xl">▼</Text>
            </TouchableOpacity>
          </View>

          {/* Stats Icon */}
          <View className="items-center mb-8">
            <Image
              source={require("../../assets/icons/levels.png")}
              style={{ width: 60, height: 60 }}
              tintColor="#F0441F"
            />
          </View>

          {/* Difficulty Selection Section */}
          <View className="mb-8">
            <View className="items-center mb-4">
              <LinearGradient
                colors={isDark ? ["#F0441F", "#FF6A00"] : ["#F05A2A", "#E04010"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ overflow: "hidden", borderRadius: 999 }}
                className="px-6 py-3"
              >
                <Text className="text-white text-base font-bold">
                  Choose Difficulty
                </Text>
              </LinearGradient>
            </View>

            <TouchableOpacity
              onPress={() => setShowDifficultyModal(true)}
              className="bg-light-orange dark:bg-dark-elevated border-2 border-orange-500 dark:border-primary/40 rounded-2xl px-6 py-4 flex-row items-center justify-between"
            >
              <Text className="text-text-primary dark:text-dark-text-primary text-xl font-bold flex-1">
                {getDifficultyLabel(selectedDifficulty)}
              </Text>
              <Text className="text-gray-400 text-xl">▼</Text>
            </TouchableOpacity>
          </View>

          {/* Continue Button */}
          <TouchableOpacity
            onPress={handleContinue}
            activeOpacity={0.85}
            style={{ marginTop: 16, shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 3 }}
          >
            <LinearGradient
              colors={["#FF5A1F", "#FF6A00"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ borderRadius: 14, overflow: "hidden", height: 52 }}
            >
              <View className="flex-1 items-center justify-center">
                <Text className="text-white text-lg font-bold">
                  Continue
                </Text>
              </View>
            </LinearGradient>
          </TouchableOpacity>

        </View>
      </ScrollView>

      {/* ── Duration Modal ──────────────────────────────────────────────────── */}
      <Modal
        visible={showDurationModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowDurationModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6">
            <View className="flex-row items-center justify-between mb-6">
              <Text className="text-xl font-bold text-gray-800 dark:text-gray-50">Select Time</Text>
              <TouchableOpacity onPress={() => setShowDurationModal(false)}>
                <Text className="text-gray-400 text-3xl font-light">×</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 400 }}>
              {durations.map((duration, index) => {
                const isPremiumLocked =
                  duration.lockType === "premium" && !userHasPremium;
                const isAdLocked =
                  duration.lockType === "ad" && !userHasPremium && showAds;
                const isAdLoading = adLoadingId === duration.id;

                return (
                  <TouchableOpacity
                    key={duration.id}
                    className={`py-4 flex-row items-center justify-between ${index !== durations.length - 1 ? "border-b border-gray-100 dark:border-dark-border" : ""
                      }`}
                    onPress={() => handleDurationSelect(duration)}
                    disabled={isAdLoading}
                  >
                    <View className="flex-row items-center gap-3">
                      <Text
                        className={`text-lg font-bold ${selectedDuration === duration.value
                          ? "text-custom-purple dark:text-purple-300"
                          : "text-gray-800 dark:text-gray-200"
                          }`}
                      >
                        {duration.label}
                      </Text>

                      {/* Premium badge */}
                      {duration.lockType === "premium" && (
                        <View className="bg-purple-100 px-3 py-1 rounded-full">
                          <Text className="text-xs font-bold text-custom-purple">
                            {duration.icon || "👑"}
                          </Text>
                        </View>
                      )}

                      {/* Ad badge */}
                      {isAdLocked && (
                        <View className="bg-light-orange px-3 py-1 rounded-full">
                          <Text className="text-xs font-bold text-orange-600">
                            📺 AD
                          </Text>
                        </View>
                      )}
                    </View>

                    <View className="flex-row items-center gap-2">
                      {isAdLoading && (
                        <ActivityIndicator size="small" color="#F97316" />
                      )}
                      {selectedDuration === duration.value &&
                        !isPremiumLocked &&
                        !isAdLoading && (
                          <Text className="text-orange-500 text-xl">✓</Text>
                        )}
                      {isPremiumLocked && (
                        <Text className="text-gray-400 text-lg">🔒</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ── Difficulty Modal ────────────────────────────────────────────────── */}
      <Modal
        visible={showDifficultyModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowDifficultyModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6">
            <View className="flex-row items-center justify-between mb-6">
              <Text className="text-xl font-bold text-gray-800 dark:text-gray-50">Select Difficulty</Text>
              <TouchableOpacity onPress={() => setShowDifficultyModal(false)}>
                <Text className="text-gray-400 text-3xl font-light">×</Text>
              </TouchableOpacity>
            </View>

            {DIFFICULTIES.map((d, index) => (
              <TouchableOpacity
                key={d.key}
                className={`py-4 flex-row items-center justify-between ${index !== DIFFICULTIES.length - 1
                  ? "border-b border-gray-100 dark:border-dark-border"
                  : ""
                  }`}
                onPress={() => handleDifficultySelect(d.key)}
              >
                <View>
                  <Text
                    className={`text-lg font-bold ${selectedDifficulty === d.key ? "text-custom-purple dark:text-purple-300" : "text-gray-800 dark:text-gray-200"
                      }`}
                  >
                    {d.label}
                  </Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400">{d.hint}</Text>
                </View>
                {selectedDifficulty === d.key && (
                  <Text className="text-orange-500 text-xl">✓</Text>
                )}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
