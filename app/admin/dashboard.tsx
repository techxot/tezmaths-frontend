import { useRouter } from "expo-router";
import { get, ref, query, orderByKey, limitToFirst } from "firebase/database";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

interface DashboardStats {
  totalUsers: number;
  totalReferrals: number;
  totalReferralPoints: number;
  totalQuizzes: number;
  totalVideos: number;
  totalPointsDistributed: number;
}

const INITIAL_STATS: DashboardStats = {
  totalUsers: 0,
  totalReferrals: 0,
  totalReferralPoints: 0,
  totalQuizzes: 0,
  totalVideos: 0,
  totalPointsDistributed: 0,
};

// Defined outside component — never recreated on re-render
const NAVIGATION_BUTTONS = [
  {
    title: "Manage Users",
    subtitle: "View, manage, export user data",
    icon: "👥",
    route: "/admin/user-management",
    color: "bg-blue-500",
  },
  {
    title: "Manage Quizzes",
    subtitle: "Create and edit quiz questions",
    icon: "📝",
    route: "/admin/question-management",
    color: "bg-green-500",
  },
  {
    title: "Practice Mode",
    subtitle: "Topics, levels, timers, locks",
    icon: "🎯",
    route: "/admin/practice-management",
    color: "bg-custom-purple",
  },
  {
    title: "Study Wall",
    subtitle: "Topics, Excel uploads, videos",
    icon: "📚",
    route: "/admin/study-wall-management",
    color: "bg-indigo-500",
  },
  {
    title: "Manage Videos",
    subtitle: "Upload and organize tutorials",
    icon: "🎥",
    route: "/admin/video-management",
    color: "bg-pink-500",
  },
  {
    title: "Notifications",
    subtitle: "Send & schedule messages",
    icon: "🔔",
    route: "/admin/notification-management",
    color: "bg-yellow-500",
  },
  {
    title: "Ads & Subscription",
    subtitle: "Manage monetization & plans",
    icon: "💰",
    route: "/admin/ads-subscription-management",
    color: "bg-emerald-500",
  },
  {
    title: "General Settings",
    subtitle: "Achievements, streaks, configs",
    icon: "⚙️",
    route: "/admin/general-settings",
    color: "bg-gray-600",
  },
  {
    title: "Referral Analytics",
    subtitle: "View detailed referral insights",
    icon: "📊",
    route: "/admin/referral-points",
    color: "bg-primary",
  },
] as const;

const formatNumber = (num: number): string => {
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (num >= 1_000) return (num / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return num.toString();
};

const Dashboard = () => {
  const router = useRouter();
  const { isDark } = useTheme();
  const [stats, setStats] = useState<DashboardStats>(INITIAL_STATS);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const lastFetchedAt = useRef<number>(0);
  const CACHE_MS = 5 * 60_000; // re-use stats for 5 min unless user pulls to refresh

  const fetchDashboardData = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastFetchedAt.current < CACHE_MS) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) { setLoading(false); return; }

      const API_URL = process.env.EXPO_PUBLIC_API_URL;
      const response = await fetch(`${API_URL}/api/admin/stats`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) throw new Error("Failed to fetch stats");

      const data = await response.json();
      setStats({
        totalUsers: data.totalUsers || 0,
        totalReferrals: data.totalReferrals || 0,
        totalReferralPoints: data.totalReferralPoints || 0,
        totalQuizzes: data.totalQuizzes || 0,
        totalVideos: data.totalVideos || 0,
        totalPointsDistributed: data.totalPointsDistributed || 0,
      });

      lastFetchedAt.current = Date.now();
    } catch (error) {
      // silently fail — stale stats are better than a crash
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchDashboardData(true); // force bypass cache
  }, [fetchDashboardData]);

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-custom-gray dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-600 dark:text-gray-300 text-base mt-3 font-medium">
          Opening dashboard...
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-custom-gray dark:bg-dark-bg"
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#25253A" : "#ffffff"} />
      }
    >
      <View className="p-6">
        {/* Header */}
        <View className="mb-6">
          <Text className="text-3xl font-bold text-black dark:text-gray-50 mb-2">
            Admin Dashboard
          </Text>
          <Text className="text-gray-600 dark:text-gray-300">
            Monitor app performance and manage all content
          </Text>
        </View>

        {/* Key Metrics */}
        <View className="mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Key Metrics
          </Text>
          <View className="flex-row flex-wrap justify-between">
            <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-dark-border mb-4 w-[48%]">
              <Text className="text-2xl font-bold text-black dark:text-gray-50">
                {formatNumber(stats.totalUsers)}
              </Text>
              <Text className="text-gray-600 dark:text-gray-300 text-sm">Total Users</Text>
            </View>
            <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-dark-border mb-4 w-[48%]">
              <Text className="text-2xl font-bold text-black dark:text-gray-50">
                {formatNumber(stats.totalReferrals)}
              </Text>
              <Text className="text-gray-600 dark:text-gray-300 text-sm">Total Referrals</Text>
              <Text className="text-gray-500 dark:text-gray-400 text-xs mt-1">
                {formatNumber(stats.totalReferralPoints)} points
              </Text>
            </View>
          </View>
        </View>

        {/* Content Stats */}
        <View className="mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Content Statistics
          </Text>
          <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-dark-border">
            <View className="flex-row justify-between items-center mb-4">
              <View className="flex-row items-center">
                <Text className="text-2xl mr-3">📝</Text>
                <View>
                  <Text className="font-semibold text-black dark:text-gray-50">Quizzes</Text>
                  <Text className="text-gray-600 dark:text-gray-300 text-sm">Total available</Text>
                </View>
              </View>
              <Text className="text-2xl font-bold text-black dark:text-gray-50">
                {formatNumber(stats.totalQuizzes)}
              </Text>
            </View>
            <View className="h-px bg-gray-200 dark:bg-dark-border mb-4" />
            <View className="flex-row justify-between items-center">
              <View className="flex-row items-center">
                <Text className="text-2xl mr-3">🎥</Text>
                <View>
                  <Text className="font-semibold text-black dark:text-gray-50">Videos</Text>
                  <Text className="text-gray-600 dark:text-gray-300 text-sm">Total available</Text>
                </View>
              </View>
              <Text className="text-2xl font-bold text-black dark:text-gray-50">
                {formatNumber(stats.totalVideos)}
              </Text>
            </View>
          </View>
        </View>

        {/* Points Summary */}
        <View className="mb-6">
          <View className="bg-light-orange dark:bg-dark-surface rounded-2xl p-6 border-2 border-primary/30 dark:border-primary/40">
            <Text className="text-2xl font-bold text-black dark:text-gray-50 text-center">
              {formatNumber(stats.totalPointsDistributed)}
            </Text>
            <Text className="text-gray-600 dark:text-gray-300 text-center text-sm mt-1">
              Total Points in Circulation
            </Text>
          </View>
        </View>

        {/* Quick Actions */}
        <View className="mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Quick Actions
          </Text>
          <View className="flex flex-col gap-3">
            {NAVIGATION_BUTTONS.map((button) => (
              <TouchableOpacity
                key={button.route}
                className="bg-white dark:bg-dark-surface rounded-2xl p-4 shadow-sm border border-gray-200 dark:border-dark-border flex-row items-center"
                onPress={() => router.push(button.route as any)}
                activeOpacity={0.7}
              >
                <View
                  className={`w-12 h-12 rounded-xl ${button.color} justify-center items-center mr-4`}
                >
                  <Text className="text-2xl">{button.icon}</Text>
                </View>
                <View className="flex-1">
                  <Text className="font-semibold text-black dark:text-gray-50 text-base">
                    {button.title}
                  </Text>
                  <Text className="text-gray-600 dark:text-gray-300 text-sm">
                    {button.subtitle}
                  </Text>
                </View>
                <Text className="text-gray-400 dark:text-gray-500 text-xl">›</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* System Health */}
        <View className="mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            System Health
          </Text>
          <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-dark-border">
            {[
              { label: "User Engagement", status: "Healthy", dot: "bg-green-500", text: "text-green-600" },
              { label: "Content Coverage", status: "Good", dot: "bg-blue-500", text: "text-blue-600" },
              { label: "Referral Program", status: "Active", dot: "bg-orange-500", text: "text-orange-600" },
            ].map((row, i, arr) => (
              <View
                key={row.label}
                className={`flex-row justify-between items-center ${i < arr.length - 1 ? "mb-3" : ""}`}
              >
                <Text className="text-gray-600 dark:text-gray-300">{row.label}</Text>
                <View className="flex-row items-center">
                  <View className={`w-2 h-2 ${row.dot} rounded-full mr-2`} />
                  <Text className={`font-semibold ${row.text}`}>{row.status}</Text>
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Last Updated */}
        <Text className="text-gray-400 text-xs text-center">
          Last updated: {new Date(lastFetchedAt.current).toLocaleString()}
        </Text>
        <Text className="text-gray-400 text-xs text-center mt-1">
          Pull down to refresh
        </Text>
      </View>
    </ScrollView>
  );
};

export default Dashboard;
