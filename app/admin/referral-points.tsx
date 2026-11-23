import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { auth } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

// ── Types ─────────────────────────────────────────────────────────────────────
interface TopReferrer {
  username: string;
  fullName: string;
  referrals: number;
  points: number;
}

interface ReferralStats {
  totalUsers: number;
  totalReferrals: number;
  totalReferralPoints: number;
  topReferrers: TopReferrer[];
}

// ── Constants (module-level) ──────────────────────────────────────────────────
const INITIAL_STATS: ReferralStats = {
  totalUsers: 0,
  totalReferrals: 0,
  totalReferralPoints: 0,
  topReferrers: [],
};

const CACHE_MS = 60_000; // 60s cache
const API_URL = process.env.EXPO_PUBLIC_API_URL;

// ── Rank badge color ──────────────────────────────────────────────────────────
const getRankBg = (i: number) =>
  i === 0 ? "bg-yellow-400" : i === 1 ? "bg-gray-400" : i === 2 ? "bg-orange-400" : "bg-blue-200";

// ── Component ─────────────────────────────────────────────────────────────────
export default function ReferralPoints() {
  const { isDark } = useTheme();
  const [stats, setStats] = useState<ReferralStats>(INITIAL_STATS);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const lastFetchedAt = useRef<number>(0);

  const fetchData = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastFetchedAt.current < CACHE_MS) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) { setLoading(false); return; }

      const response = await fetch(`${API_URL}/api/admin/referrals`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) throw new Error("Failed to fetch referrals");

      const data = await response.json();
      setStats({
        totalUsers: data.totalUsers || 0,
        totalReferrals: data.totalReferrals || 0,
        totalReferralPoints: data.totalReferralPoints || 0,
        topReferrers: data.topReferrers || [],
      });

      lastFetchedAt.current = Date.now();
    } catch {
      // silently keep stale data
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Run once on mount
  useState(() => { fetchData(); });

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchData(true);
  }, [fetchData]);

  const avgReferrals =
    stats.totalUsers > 0
      ? (stats.totalReferrals / stats.totalUsers).toFixed(2)
      : "0";

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-custom-gray dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-600 dark:text-gray-300 text-base mt-3 font-medium">
          Loading referral data...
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
        <Text className="text-3xl font-bold text-black dark:text-gray-50 text-center mb-8">
          Referral Analytics
        </Text>

        {/* Overview Cards */}
        <View className="mb-8">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Overview
          </Text>
          <View className="flex-row justify-between mb-4">
            {[
              { label: "Total Users", value: stats.totalUsers },
              { label: "Total Referrals", value: stats.totalReferrals },
            ].map(({ label, value }) => (
              <View
                key={label}
                className="bg-white dark:bg-dark-surface rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-dark-border w-[48%]"
              >
                <Text className="text-2xl font-bold text-black dark:text-gray-50">{value}</Text>
                <Text className="text-gray-600 dark:text-gray-300 text-sm">{label}</Text>
              </View>
            ))}
          </View>
          <View className="bg-light-orange dark:bg-dark-surface rounded-2xl p-6 border-2 border-primary/30 dark:border-primary/40">
            <Text className="text-2xl font-bold text-black dark:text-gray-50 text-center">
              {stats.totalReferralPoints}
            </Text>
            <Text className="text-gray-600 dark:text-gray-300 text-center text-sm mt-1">
              Total Referral Points Distributed
            </Text>
          </View>
        </View>

        {/* Top Referrers */}
        <View className="mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Top Referrers
          </Text>
          <View className="bg-white dark:bg-dark-surface rounded-2xl shadow-sm border border-gray-200 dark:border-dark-border">
            {stats.topReferrers.length === 0 ? (
              <View className="p-6">
                <Text className="text-gray-600 dark:text-gray-300 text-center">No referrals yet</Text>
              </View>
            ) : (
              stats.topReferrers.map((user, i) => (
                <View
                  key={user.username}
                  className={`p-4 flex-row justify-between items-center ${i !== stats.topReferrers.length - 1 ? "border-b border-gray-200 dark:border-dark-border" : ""
                    }`}
                >
                  <View className="flex-1">
                    <View className="flex-row items-center mb-1">
                      <View
                        className={`w-6 h-6 rounded-full mr-3 justify-center items-center ${getRankBg(i)}`}
                      >
                        <Text className="text-xs font-bold text-white">
                          {i + 1}
                        </Text>
                      </View>
                      <Text className="font-semibold text-black dark:text-gray-50 text-base flex-1 ">
                        {user.fullName}
                      </Text>
                    </View>
                    <Text className="text-gray-600 dark:text-gray-400 text-xs ml-9">
                      @{user.username}
                    </Text>
                  </View>
                  <View className="items-end">
                    <Text className="font-bold text-black dark:text-gray-50 text-lg">
                      {user.referrals}
                    </Text>
                    <Text className="text-gray-600 dark:text-gray-400 text-xs">referrals</Text>
                    <Text className="text-gray-500 dark:text-gray-400 text-xs">{user.points} pts</Text>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>

        {/* Additional Insights */}
        <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-dark-border">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Additional Insights
          </Text>
          {[
            { label: "Avg. Referrals per User", value: avgReferrals },
            { label: "Points per Referral (to referrer)", value: "10 points" },
            { label: "Points per Referral (to new user)", value: "5 points" },
          ].map(({ label, value }) => (
            <View key={label} className="flex-row justify-between mb-3 last:mb-0">
              <Text className="text-gray-600 dark:text-gray-300 flex-1">{label}:</Text>
              <Text className="font-semibold text-black dark:text-gray-50">{value}</Text>
            </View>
          ))}
        </View>

        {/* Last updated */}
        <Text className="text-gray-400 text-xs text-center mt-6">
          Last updated: {lastFetchedAt.current > 0 ? new Date(lastFetchedAt.current).toLocaleString() : "—"}
        </Text>
        <Text className="text-gray-400 text-xs text-center mt-1">
          Pull down to refresh
        </Text>
      </View>
    </ScrollView>
  );
}
