import { get, ref } from "firebase/database";
import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { database } from "../../firebase/firebaseConfig";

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

const CACHE_MS = 60_000; // 60s cache — same as dashboard
const usersRef = ref(database, "users"); // stable ref, never recreated

// ── Rank badge color ──────────────────────────────────────────────────────────
const getRankBg = (i: number) =>
  i === 0 ? "bg-yellow-400" : i === 1 ? "bg-gray-400" : i === 2 ? "bg-orange-400" : "bg-blue-200";

// ── Component ─────────────────────────────────────────────────────────────────
export default function ReferralPoints() {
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
      const snapshot = await get(usersRef);
      if (!snapshot.exists()) return;

      let totalUsers = 0;
      let totalRefs = 0;
      const referrers: TopReferrer[] = [];

      // forEach avoids materialising the entire users object into memory at once
      snapshot.forEach((child) => {
        const u = child.val();
        if (u?.email === "tezmaths@admin.com") return;
        totalUsers++;
        const r = u?.referrals ?? 0;
        totalRefs += r;
        if (r > 0) {
          referrers.push({
            username: u.username ?? "unknown",
            fullName: u.fullName ?? "Unknown",
            referrals: r,
            points: u.totalPoints ?? 0,
          });
        }
      });

      // Sort descending, keep top 10 — done in one pass
      referrers.sort((a, b) => b.referrals - a.referrals);

      setStats({
        totalUsers,
        totalReferrals: totalRefs,
        totalReferralPoints: totalRefs * 10,
        topReferrers: referrers.slice(0, 10),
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
      <View className="flex-1 justify-center items-center bg-custom-gray">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-600 text-base mt-3 font-medium">
          Loading referral data...
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-custom-gray"
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
    >
      <View className="p-6">
        {/* Header */}
        <Text className="text-3xl font-bold text-black text-center mb-8">
          Referral Analytics
        </Text>

        {/* Overview Cards */}
        <View className="mb-8">
          <Text className="text-xl font-semibold text-gray-700 mb-4">
            Overview
          </Text>
          <View className="flex-row justify-between mb-4">
            {[
              { label: "Total Users", value: stats.totalUsers },
              { label: "Total Referrals", value: stats.totalReferrals },
            ].map(({ label, value }) => (
              <View
                key={label}
                className="bg-white rounded-2xl p-6 shadow-sm border border-gray-200 w-[48%]"
              >
                <Text className="text-2xl font-bold text-black">{value}</Text>
                <Text className="text-gray-600 text-sm">{label}</Text>
              </View>
            ))}
          </View>
          <View className="bg-light-orange rounded-2xl p-6 border-2 border-primary/30">
            <Text className="text-2xl font-bold text-black text-center">
              {stats.totalReferralPoints}
            </Text>
            <Text className="text-gray-600 text-center text-sm mt-1">
              Total Referral Points Distributed
            </Text>
          </View>
        </View>

        {/* Top Referrers */}
        <View className="mb-6">
          <Text className="text-xl font-semibold text-gray-700 mb-4">
            Top Referrers
          </Text>
          <View className="bg-white rounded-2xl shadow-sm border border-gray-200">
            {stats.topReferrers.length === 0 ? (
              <View className="p-6">
                <Text className="text-gray-600 text-center">No referrals yet</Text>
              </View>
            ) : (
              stats.topReferrers.map((user, i) => (
                <View
                  key={user.username}
                  className={`p-4 flex-row justify-between items-center ${i !== stats.topReferrers.length - 1 ? "border-b border-gray-200" : ""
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
                      <Text className="font-semibold text-black text-base flex-1">
                        {user.fullName}
                      </Text>
                    </View>
                    <Text className="text-gray-600 text-xs ml-9">
                      @{user.username}
                    </Text>
                  </View>
                  <View className="items-end">
                    <Text className="font-bold text-black text-lg">
                      {user.referrals}
                    </Text>
                    <Text className="text-gray-600 text-xs">referrals</Text>
                    <Text className="text-gray-500 text-xs">{user.points} pts</Text>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>

        {/* Additional Insights */}
        <View className="bg-white rounded-2xl p-6 shadow-sm border border-gray-200">
          <Text className="text-xl font-semibold text-gray-700 mb-4">
            Additional Insights
          </Text>
          {[
            { label: "Avg. Referrals per User", value: avgReferrals },
            { label: "Points per Referral (to referrer)", value: "10 points" },
            { label: "Points per Referral (to new user)", value: "5 points" },
          ].map(({ label, value }) => (
            <View key={label} className="flex-row justify-between mb-3 last:mb-0">
              <Text className="text-gray-600 flex-1">{label}:</Text>
              <Text className="font-semibold text-black">{value}</Text>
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
