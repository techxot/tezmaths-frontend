import { FontAwesome } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Image,
  Text,
  View,
} from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import { BANNER_AD_UNIT_ID } from "../../utils/adService";
import { useAds } from "../../utils/adContext";
import UserListenerService from "../../utils/UserListenerService";
import { useTheme } from "../../contexts/ThemeContext";

// ─── Config ───────────────────────────────────────────────────────────────────

const AD_EVERY_N_ACHIEVEMENTS = 5;

// ─── Achievements ─────────────────────────────────────────────────────────────

const ACHIEVEMENTS = [
  { id: 1, type: 'streak', value: 7, title: '7 Days - Focused' },
  { id: 2, type: 'streak', value: 15, title: '15 Days - Warrior' },
  { id: 3, type: 'streak', value: 30, title: '30 Days - Maths Hero' },
  { id: 4, type: 'streak', value: 60, title: '60 Days - Unbreakable' },
  { id: 5, type: 'streak', value: 100, title: '100 Days - Maths King' },
  { id: 6, type: 'streak', value: 200, title: '200 Days - TezMaths King' },
  { id: 7, type: 'streak', value: 365, title: '365 Days - TezMaths Legend' },
  { id: 8, type: 'level', value: 5, title: 'Level 5 - Bronze' },
  { id: 9, type: 'level', value: 10, title: 'Level 10 - Silver' },
  { id: 10, type: 'level', value: 25, title: 'Level 25 - Gold' },
  { id: 11, type: 'level', value: 50, title: 'Level 50 - Diamond' },
  { id: 12, type: 'level', value: 75, title: 'Level 75 - Elite' },
  { id: 13, type: 'level', value: 100, title: 'Level 100 - Heroic' },
  { id: 14, type: 'score', value: 2500, title: '2.5K Points' },
  { id: 15, type: 'score', value: 5000, title: '5K Points' },
  { id: 16, type: 'score', value: 10000, title: '10K Points' },
  { id: 17, type: 'score', value: 25000, title: '25K Points' },
  { id: 18, type: 'score', value: 50000, title: '50K Points' },
  { id: 19, type: 'score', value: 100000, title: '100K Points' },
  { id: 20, type: 'score', value: 500000, title: '500K Points' },
  { id: 21, type: 'score', value: 1000000, title: '1M Points' },
  { id: 22, type: 'score', value: 2500000, title: '2.5M Points' },
  { id: 23, type: 'score', value: 5000000, title: '5M Points' },
];

// ─── Types ────────────────────────────────────────────────────────────────────

type Achievement = typeof ACHIEVEMENTS[number];
type ListItem = Achievement | { type: 'ad'; id: string };

// ─── Component ────────────────────────────────────────────────────────────────

export default function Achievements() {
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();
  const [userData, setUserData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [progressData, setProgressData] = useState<any>({});

  useEffect(() => {
    const backAction = () => {
      router.push("/user/home");
      return true;
    };
    const backHandler = BackHandler.addEventListener("hardwareBackPress", backAction);
    return () => backHandler.remove();
  }, [router]);

  useEffect(() => {
    const service = UserListenerService.getInstance();
    const unsubscribe = service.subscribe((data) => {
      setUserData(data);

      const progress: any = {};
      ACHIEVEMENTS.forEach((achievement) => {
        if (achievement.type === 'level') {
          const completedLevelsCount = data.completedLevels
            ? Object.values(data.completedLevels).filter((level: any) => level === true).length
            : 0;
          progress[achievement.id] = Math.min(100, (completedLevelsCount / achievement.value) * 100);
        } else if (achievement.type === 'score') {
          progress[achievement.id] = Math.min(100, ((data?.totalPoints || 0) / achievement.value) * 100);
        } else if (achievement.type === 'streak') {
          progress[achievement.id] = Math.min(100, ((data?.streak || 0) / achievement.value) * 100);
        }
      });

      setProgressData(progress);
      setLoading(false);
    });

    return unsubscribe;
  }, []);

  // ─── Build list with injected ads ──────────────────────────────────────────

  const listData: ListItem[] = useMemo(() => {
    const items: ListItem[] = [];
    ACHIEVEMENTS.forEach((achievement, index) => {
      items.push(achievement);
      if (showAds && (index + 1) % AD_EVERY_N_ACHIEVEMENTS === 0) {
        items.push({ type: 'ad', id: `ad_after_${index}` });
      }
    });
    return items;
  }, [showAds]);

  // ─── Render helpers ────────────────────────────────────────────────────────

  const renderItem = ({ item }: { item: ListItem }) => {
    if (item.type === 'ad') {
      return (
        <View style={{ alignItems: "center", overflow: "hidden", width: "100%" }} className="py-2 mb-4">
          <BannerAd
            unitId={BANNER_AD_UNIT_ID!}
            size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
            requestOptions={{ requestNonPersonalizedAdsOnly: true }}
          />
        </View>
      );
    }

    const achievement = item as Achievement;
    let isCompleted = false;
    let progress = 0;

    if (achievement.type === 'level') {
      const completedLevelsCount = userData?.completedLevels
        ? Object.values(userData.completedLevels).filter((level) => level === true).length
        : 0;
      isCompleted = completedLevelsCount >= achievement.value;
      progress = progressData[achievement.id] || 0;
    } else if (achievement.type === 'score') {
      isCompleted = (userData?.totalPoints || 0) >= achievement.value;
      progress = progressData[achievement.id] || 0;
    } else if (achievement.type === 'streak') {
      isCompleted = (userData?.streak || 0) >= achievement.value;
      progress = progressData[achievement.id] || 0;
    }

    return (
      <View
        className={`flex-row items-center gap-4 p-6 mb-4 rounded-2xl ${isCompleted ? "bg-white dark:bg-dark-surface border border-primary" : "bg-light-orange dark:bg-dark-surface"
          }`}
      >
        <View className="ml-4 flex-1">
          <Text className={`text-lg font-bold ${isCompleted ? "text-black dark:text-gray-50" : "text-gray-500 dark:text-gray-400"}`}>
            {achievement.title}
          </Text>
          <Text className={`text-sm ${isCompleted ? "text-primary" : "text-gray-500 dark:text-gray-400"}`}>
            {achievement.type === 'level'
              ? `Complete ${achievement.value} quiz levels`
              : achievement.type === 'score'
                ? `Earn ${achievement.value} total points`
                : `Practice ${achievement.value} days in a row`}
          </Text>
          {!isCompleted && (
            <View className="mt-2">
              <View className="h-2 bg-gray-300 dark:bg-gray-600 rounded-full overflow-hidden">
                <View
                  className="h-full bg-primary rounded-full"
                  style={{ width: `${progress}%` }}
                />
              </View>
              <Text className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {progress.toFixed(0)}% complete
              </Text>
            </View>
          )}
        </View>

        {isCompleted ? (
          <View className="bg-primary w-12 h-12 rounded-full flex items-center justify-center">
            <FontAwesome name="trophy" size={24} color="white" />
          </View>
        ) : (
          <View className="bg-gray-300 dark:bg-gray-600 w-12 h-12 rounded-full flex items-center justify-center">
            <FontAwesome name="lock" size={24} color="white" />
          </View>
        )}
      </View>
    );
  };

  const renderHeader = () => (
    <View className="bg-light-orange dark:bg-dark-surface mx-4 my-4 p-6 rounded-2xl">
      <Text className="text-2xl font-black text-custom-purple dark:text-[#B84C8A] text-center mb-4">
        Your Progress
      </Text>
      <View className="flex-row justify-between">
        <View className="items-center">
          <Text className="text-sm text-gray-500 dark:text-gray-400">Level</Text>
          <Text className="text-xl font-bold text-primary">
            {userData?.completedLevels
              ? Object.values(userData.completedLevels).filter((level) => level === true).length
              : 0}
          </Text>
        </View>
        <View className="items-center">
          <Text className="text-sm text-gray-500 dark:text-gray-400">Total Points</Text>
          <Text className="text-xl font-bold text-primary">
            {userData?.totalPoints % 1 !== 0
              ? Math.round(userData.totalPoints * 10) / 10
              : userData?.totalPoints || 0}
          </Text>
        </View>
        <View className="items-center">
          <Text className="text-sm text-gray-500 dark:text-gray-400">Streak</Text>
          <Text className="text-xl font-bold text-primary">
            {userData?.streak || 0}🔥
          </Text>
        </View>
      </View>
    </View>
  );

  // ─── Loading ───────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View className="flex-1 bg-[#FFF2CC] dark:bg-dark-bg items-center justify-center">
        <ActivityIndicator size="large" color="#F97316" />
      </View>
    );
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <View className="flex-1 bg-background dark:bg-dark-bg">
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginHorizontal: 4, marginTop: 12, borderRadius: 17, height: 72 }}
      >
        <View className="flex-1 px-5 flex-row justify-center items-center">
          <Image
            source={require("../../assets/icons/ribbon-badge.png")}
            style={{ width: 26, height: 26 }}
            tintColor="#FFFFFF"
          />
          <Text className="text-white text-2xl font-black tracking-tight ml-2">
            Achievements
          </Text>
        </View>
      </LinearGradient>

      <FlatList
        data={listData}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        ListHeaderComponent={renderHeader}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 20 }}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}
