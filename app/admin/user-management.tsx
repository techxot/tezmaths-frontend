import * as FileSystem from "expo-file-system";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { ref, remove } from "firebase/database";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

const API_URL = process.env.EXPO_PUBLIC_API_URL;

interface User {
  id: string;
  fullName?: string;
  username?: string;
  email?: string;
  phoneNumber?: string;
  xp?: number;
  totalPoints?: number;
  points?: number;
  highScore?: number;
  referrals?: number;
  referralsSent?: number;
  currentLevel?: number;
  highestCompletedLevelCompleted?: number;
  completedLevels?: Record<string, boolean>;
  avatar?: number;
  createdAt?: number;
  lastActivity?: number;
  isPremium?: boolean;
  subscriptionStatus?: string;
  subscriptionPlan?: string;
  subscriptionStartDate?: number;
  subscriptionEndDate?: number;
  totalQuizzesPlayed?: number;
  totalPracticeSessions?: number;
  averageScore?: number;
  totalTimeSpent?: number;
  streak?: number;
  lastCompletionDate?: string;
  contacts?: { permissionGranted?: boolean; totalCount?: number };
}

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  contactsOkCount?: number;
}

export default function UserManagement() {
  const router = useRouter();
  const { isDark } = useTheme();
  const [users, setUsers] = useState<User[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [meta, setMeta] = useState<PaginationMeta>({ total: 0, page: 1, limit: 50, totalPages: 1 });

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentPage = useRef(1);

  // ── Fetch helper ─────────────────────────────────────────────────────────────
  const fetchUsers = useCallback(async (page: number, search: string, append: boolean = false) => {
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        Alert.alert("Error", "Not authenticated. Please log in again.");
        setLoading(false);
        return;
      }

      const url = `${API_URL}/api/admin/users?page=${page}&limit=50&search=${encodeURIComponent(search)}`;
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err?.error?.message || `Request failed (${response.status})`);
      }

      const data = await response.json();
      if (append) {
        setUsers((prev) => [...prev, ...data.users]);
      } else {
        setUsers(data.users);
      }
      setMeta({ total: data.total, page: data.page, limit: data.limit, totalPages: data.totalPages, contactsOkCount: data.contactsOkCount });
      currentPage.current = data.page;
    } catch (error: any) {
      console.error("fetchUsers error:", error.message);
      Alert.alert("Error", error.message || "Failed to fetch users");
    } finally {
      setLoading(false);
      setLoadingMore(false);
      setRefreshing(false);
    }
  }, []);

  // ── Initial fetch ────────────────────────────────────────────────────────────
  useEffect(() => {
    fetchUsers(1, "");
  }, [fetchUsers]);

  // ── Debounced search ─────────────────────────────────────────────────────────
  const handleSearchChange = useCallback((text: string) => {
    setSearchQuery(text);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setLoading(true);
      setUsers([]);
      fetchUsers(1, text);
    }, 500);
  }, [fetchUsers]);

  // ── Load more ────────────────────────────────────────────────────────────────
  const handleLoadMore = useCallback(() => {
    if (loadingMore || currentPage.current >= meta.totalPages) return;
    setLoadingMore(true);
    fetchUsers(currentPage.current + 1, searchQuery, true);
  }, [loadingMore, meta.totalPages, searchQuery, fetchUsers]);

  // ── Pull to refresh ──────────────────────────────────────────────────────────
  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    setUsers([]);
    fetchUsers(1, searchQuery);
  }, [searchQuery, fetchUsers]);

  // ── Delete ───────────────────────────────────────────────────────────────────
  const handleDeleteUser = useCallback((userId: string) => {
    Alert.alert("Delete User", "Are you sure you want to delete this user?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await remove(ref(database, `users/${userId}`));
          setUsers((prev) => prev.filter((u) => u.id !== userId));
          setMeta((prev) => ({ ...prev, total: prev.total - 1 }));
          Alert.alert("Done", "User deleted successfully.");
        },
      },
    ]);
  }, []);

  // ── CSV ──────────────────────────────────────────────────────────────────────
  const convertToCSV = (data: User[]) => {
    if (data.length === 0) return "";
    const headers = [
      "User ID", "Full Name", "Username", "Email", "Phone Number",
      "Total Points (XP)", "Current Points", "High Score",
      "Referrals Received", "Referrals Sent", "Current Level",
      "Highest Level Completed", "Completed Levels Count", "Avatar ID",
      "Account Created", "Last Activity", "Is Premium", "Subscription Status",
      "Subscription Plan", "Subscription Start Date", "Subscription End Date",
      "Total Quizzes Played", "Total Practice Sessions", "Average Score",
      "Total Time Spent (mins)", "Current Streak (days)", "Last Played Date",
      "Contacts Permission", "Contacts Saved",
    ];
    let csv = headers.map((h) => `"${h}"`).join(",") + "\n";
    data.forEach((user) => {
      const row = [
        user.id,
        user.fullName || "N/A",
        user.username || "N/A",
        user.email || "N/A",
        user.phoneNumber || "N/A",
        user.xp || user.totalPoints || 0,
        user.points || 0,
        user.highScore || 0,
        user.referrals || 0,
        user.referralsSent || 0,
        user.currentLevel || 0,
        user.highestCompletedLevelCompleted || 0,
        user.completedLevels
          ? Object.values(user.completedLevels).filter(Boolean).length
          : 0,
        user.avatar ?? "N/A",
        user.createdAt ? new Date(user.createdAt).toLocaleDateString() : "N/A",
        user.lastActivity ? new Date(user.lastActivity).toLocaleDateString() : "N/A",
        user.isPremium ? "Yes" : "No",
        user.subscriptionStatus || "Free",
        user.subscriptionPlan || "None",
        user.subscriptionStartDate
          ? new Date(user.subscriptionStartDate).toLocaleDateString()
          : "N/A",
        user.subscriptionEndDate
          ? new Date(user.subscriptionEndDate).toLocaleDateString()
          : "N/A",
        user.totalQuizzesPlayed || 0,
        user.totalPracticeSessions || 0,
        user.averageScore || 0,
        user.totalTimeSpent ? Math.round(user.totalTimeSpent / 60) : 0,
        user.streak || 0,
        user.lastCompletionDate || "Never",
        user.contacts?.permissionGranted ? "Granted" : user.contacts ? "Denied" : "Not opened",
        user.contacts?.totalCount ?? 0,
      ];
      csv +=
        row
          .map((f) => `"${String(f).replace(/"/g, '""')}"`)
          .join(",") + "\n";
    });
    return csv;
  };

  const handleDownloadCSV = async () => {
    try {
      setIsDownloading(true);

      // Fetch ALL users for CSV export (no pagination)
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        Alert.alert("Error", "Not authenticated. Please log in again.");
        return;
      }

      const url = `${API_URL}/api/admin/users?page=1&limit=10000`;
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        throw new Error("Failed to fetch users for CSV export");
      }

      const data = await response.json();
      const allUsers: User[] = data.users;

      if (allUsers.length === 0) {
        Alert.alert("No Data", "There are no users to download.");
        return;
      }

      const csvContent = convertToCSV(allUsers);
      const timestamp = new Date().toISOString().split("T")[0];
      const fileName = `TezMaths_Users_${timestamp}.csv`;
      const fileUri = `${FileSystem.documentDirectory}${fileName}`;
      await FileSystem.writeAsStringAsync(fileUri, csvContent, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const available = await Sharing.isAvailableAsync();
      if (available) {
        await Sharing.shareAsync(fileUri, {
          mimeType: "text/csv",
          dialogTitle: "Save Users CSV File",
          UTI: "public.comma-separated-values-text",
        });
        Alert.alert("Success", `CSV with ${allUsers.length} users created!`);
      } else {
        Alert.alert("Saved", `File saved at: ${fileUri}`);
      }
    } catch (error) {
      Alert.alert("Error", "Failed to download CSV. Please try again.");
    } finally {
      setIsDownloading(false);
    }
  };

  // ── Row renderer ─────────────────────────────────────────────────────────────
  const renderItem = useCallback(
    ({ item }: { item: User }) => (
      <View className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-4 border border-gray-200 dark:border-dark-border">
        {/* Name / Username */}
        <View className="mb-3 pb-3 border-b border-gray-200 dark:border-dark-border">
          <Text className="text-lg font-black text-primary mb-1">
            {item.fullName || "N/A"}
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 text-sm">@{item.username || "N/A"}</Text>
        </View>

        {/* Contact Info */}
        <View className="mb-3">
          <Text className="text-gray-600 dark:text-gray-300 mb-1">
            <Text className="font-bold text-black dark:text-gray-50">📧 Email:</Text>{" "}
            {item.email || "N/A"}
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 mb-1">
            <Text className="font-bold text-black dark:text-gray-50">📱 Phone:</Text>{" "}
            {item.phoneNumber || "N/A"}
          </Text>
        </View>

        {/* Stats */}
        <View className="mb-3 pb-3 border-b border-gray-200 dark:border-dark-border">
          <View className="flex-row justify-between mb-2">
            <View className="flex-1">
              <Text className="text-gray-600 dark:text-gray-300">
                <Text className="font-bold text-black dark:text-gray-50">🏆 High Score:</Text>{" "}
                {item.highScore || 0}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-gray-600 dark:text-gray-300">
                <Text className="font-bold text-black dark:text-gray-50">⭐ Total XP:</Text>{" "}
                {item.xp || item.totalPoints || 0}
              </Text>
            </View>
          </View>
          <View className="flex-row justify-between mb-2">
            <View className="flex-1">
              <Text className="text-gray-600 dark:text-gray-300">
                <Text className="font-bold text-black dark:text-gray-50">💎 Points:</Text>{" "}
                {item.points || 0}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-gray-600 dark:text-gray-300">
                <Text className="font-bold text-black dark:text-gray-50">👥 Referrals:</Text>{" "}
                {item.referrals || 0}
              </Text>
            </View>
          </View>
          <View className="flex-row justify-between">
            <View className="flex-1">
              <Text className="text-gray-600 dark:text-gray-300">
                <Text className="font-bold text-black dark:text-gray-50">📤 Sent:</Text>{" "}
                {item.referralsSent || 0}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-gray-600 dark:text-gray-300">
                <Text className="font-bold text-black dark:text-gray-50">🎮 Level:</Text>{" "}
                {item.currentLevel || 0}
              </Text>
            </View>
          </View>
        </View>

        {/* Additional Info */}
        <View className="mb-3">
          <Text className="text-gray-600 dark:text-gray-300 mb-1">
            <Text className="font-bold text-black dark:text-gray-50">🎯 Completed:</Text>{" "}
            {item.completedLevels
              ? Object.values(item.completedLevels).filter(Boolean).length
              : 0}{" "}
            levels
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 mb-1">
            <Text className="font-bold text-black dark:text-gray-50">👤 Avatar:</Text>{" "}
            {item.avatar ?? "N/A"}
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 mb-1">
            <Text className="font-bold text-black dark:text-gray-50">🔥 Streak:</Text>{" "}
            {item.streak || 0} days
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 mb-1">
            <Text className="font-bold text-black dark:text-gray-50">📅 Last Played:</Text>{" "}
            {item.lastCompletionDate || "Never"}
          </Text>
          {item.isPremium && (
            <Text className="text-primary font-bold mb-1">💳 Premium User</Text>
          )}

          {/* Contacts badge */}
          {item.contacts ? (
            <Text className="text-gray-600 dark:text-gray-300 mb-1">
              <Text className="font-bold text-black dark:text-gray-50">📋 Contacts:</Text>{" "}
              {item.contacts.permissionGranted
                ? `✓ Granted (${item.contacts.totalCount ?? 0} saved)`
                : "✗ Permission denied"}
            </Text>
          ) : (
            <Text className="text-gray-400 text-xs mb-1">
              📋 Contacts: not synced yet
            </Text>
          )}
        </View>

        {/* Action Buttons */}
        <View className="flex-row gap-2 mt-1">
          {/* View Contacts */}
          <TouchableOpacity
            className="bg-blue-500 py-2 px-3 rounded-lg flex-1 items-center"
            onPress={() =>
              router.push({
                pathname: "/admin/user-contacts" as any,
                params: {
                  userId: item.id,
                  userName: item.username ?? item.fullName ?? "User",
                },
              })
            }
          >
            <Text className="text-white font-bold text-sm">📋 Contacts</Text>
          </TouchableOpacity>

          {/* Delete */}
          <TouchableOpacity
            className="bg-red-500 py-2 px-3 rounded-lg flex-1 items-center"
            onPress={() => handleDeleteUser(item.id)}
          >
            <Text className="text-white font-medium text-sm">🗑️ Delete</Text>
          </TouchableOpacity>
        </View>
      </View>
    ),
    [handleDeleteUser, router]
  );

  const keyExtractor = useCallback((item: User) => item.id, []);

  // ── Footer (Load More button) ────────────────────────────────────────────────
  const renderFooter = useCallback(() => {
    if (currentPage.current >= meta.totalPages) return null;
    return (
      <TouchableOpacity
        className={`py-3 px-4 rounded-xl mb-4 items-center ${loadingMore ? "bg-gray-400" : "bg-primary"}`}
        onPress={handleLoadMore}
        disabled={loadingMore}
      >
        {loadingMore ? (
          <ActivityIndicator color="white" size="small" />
        ) : (
          <Text className="text-white font-bold text-base">
            Load More ({users.length} of {meta.total})
          </Text>
        )}
      </TouchableOpacity>
    );
  }, [meta, loadingMore, handleLoadMore, users.length]);

  // ── Loading state ────────────────────────────────────────────────────────────
  if (loading && users.length === 0) {
    return (
      <View className="flex-1 bg-custom-gray dark:bg-dark-bg justify-center items-center">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-500 dark:text-gray-400 mt-3">Loading users...</Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-custom-gray dark:bg-dark-bg p-6">
      <Text className="text-3xl font-bold text-black dark:text-gray-50 text-center mb-4">
        All Users
      </Text>

      {/* Stats Summary */}
      <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4 border border-gray-200 dark:border-dark-border">
        <View className="flex-row justify-around">
          <View className="items-center">
            <Text className="text-2xl font-black text-primary">
              {meta.total}
            </Text>
            <Text className="text-gray-600 dark:text-gray-300 text-sm">Total Users</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-black text-primary">
              {users.length}
            </Text>
            <Text className="text-gray-600 dark:text-gray-300 text-sm">Loaded</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-black text-blue-500">
              {meta.contactsOkCount ?? 0}
            </Text>
            <Text className="text-gray-600 dark:text-gray-300 text-sm">Contacts OK</Text>
          </View>
        </View>
      </View>

      {/* Download CSV */}
      <TouchableOpacity
        className={`py-3 px-4 rounded-xl mb-4 items-center flex-row justify-center ${isDownloading || meta.total === 0 ? "bg-gray-400" : "bg-green-600"
          }`}
        onPress={handleDownloadCSV}
        disabled={isDownloading || meta.total === 0}
      >
        {isDownloading ? (
          <>
            <ActivityIndicator color="white" size="small" style={{ marginRight: 8 }} />
            <Text className="text-white font-bold text-base">
              Generating CSV...
            </Text>
          </>
        ) : (
          <>
            <Text className="text-white font-bold text-base mr-2">
              📥 Download Users CSV
            </Text>
            <Text className="text-white text-sm">({meta.total} users)</Text>
          </>
        )}
      </TouchableOpacity>

      {/* Search */}
      <TextInput
        placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
        style={{color: isDark ? "#F9FAFB" : "#000000"}}
        className="bg-white dark:bg-gray-800 border border-gray-300 dark:border-dark-border rounded-lg p-3 mb-4 dark:text-gray-50"
        placeholder="Search by name, username, email or phone"
        value={searchQuery}
        onChangeText={handleSearchChange}
      />

      {/* User List */}
      <FlatList
        data={users}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        removeClippedSubviews={true}
        maxToRenderPerBatch={8}
        windowSize={10}
        initialNumToRender={6}
        getItemLayout={undefined}
        contentContainerStyle={{ paddingBottom: 30 }}
        ListFooterComponent={renderFooter}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#25253A" : "#ffffff"} />
        }
        ListEmptyComponent={
          <View className="items-center justify-center py-12">
            <Text className="text-gray-500 dark:text-gray-400 text-lg">No users found</Text>
            <Text className="text-gray-400 text-sm mt-2">
              Try adjusting your search query
            </Text>
          </View>
        }
      />
    </View>
  );
}
