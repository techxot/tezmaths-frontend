import { onValue, ref, remove } from "firebase/database";
import { useRouter } from "expo-router";
import React, { useEffect, useState, useCallback, useMemo } from "react";
import {
  Alert,
  FlatList,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ActivityIndicator,
} from "react-native";
import { database } from "../../firebase/firebaseConfig";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";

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

export default function UserManagement() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);
  const [loading, setLoading] = useState(true);

  // ── Realtime listener ────────────────────────────────────────────────────────
  useEffect(() => {
    const usersRef = ref(database, "users");
    const unsubscribe = onValue(usersRef, (snapshot) => {
      const data = snapshot.val();
      const userList: User[] = data
        ? Object.keys(data)
          .map((key) => ({ id: key, ...data[key] }))
          .filter((u) => u.email !== "tezmaths@admin.com")
          .reverse()
        : [];
      setUsers(userList);
      setLoading(false);
    });
    return () => unsubscribe(); // cleanup listener on unmount
  }, []);

  // ── Search — useMemo so no extra state needed ────────────────────────────────
  const filteredUsers = useMemo(() => {
    if (!searchQuery.trim()) return users;
    const q = searchQuery.toLowerCase();
    return users.filter(
      (u) =>
        u.username?.toLowerCase().includes(q) ||
        u.fullName?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        u.phoneNumber?.includes(searchQuery)
    );
  }, [searchQuery, users]);

  // ── Delete ───────────────────────────────────────────────────────────────────
  const handleDeleteUser = useCallback((userId: string) => {
    Alert.alert("Delete User", "Are you sure you want to delete this user?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await remove(ref(database, `users/${userId}`));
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
      if (users.length === 0) {
        Alert.alert("No Data", "There are no users to download.");
        return;
      }
      const csvContent = convertToCSV(users);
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
        Alert.alert("Success", `CSV with ${users.length} users created!`);
      } else {
        Alert.alert("Saved", `File saved at: ${fileUri}`);
      }
    } catch (error) {
      Alert.alert("Error", "Failed to download CSV. Please try again.");
    } finally {
      setIsDownloading(false);
    }
  };

  // ── Row renderer — memoized so FlatList doesn't re-render unchanged rows ─────
  const renderItem = useCallback(
    ({ item }: { item: User }) => (
      <View className="bg-white p-4 rounded-xl mb-4 border border-gray-200">
        {/* Name / Username */}
        <View className="mb-3 pb-3 border-b border-gray-200">
          <Text className="text-lg font-black text-primary mb-1">
            {item.fullName || "N/A"}
          </Text>
          <Text className="text-gray-600 text-sm">@{item.username || "N/A"}</Text>
        </View>

        {/* Contact Info */}
        <View className="mb-3">
          <Text className="text-gray-600 mb-1">
            <Text className="font-bold text-black">📧 Email:</Text>{" "}
            {item.email || "N/A"}
          </Text>
          <Text className="text-gray-600 mb-1">
            <Text className="font-bold text-black">📱 Phone:</Text>{" "}
            {item.phoneNumber || "N/A"}
          </Text>
        </View>

        {/* Stats */}
        <View className="mb-3 pb-3 border-b border-gray-200">
          <View className="flex-row justify-between mb-2">
            <View className="flex-1">
              <Text className="text-gray-600">
                <Text className="font-bold text-black">🏆 High Score:</Text>{" "}
                {item.highScore || 0}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-gray-600">
                <Text className="font-bold text-black">⭐ Total XP:</Text>{" "}
                {item.xp || item.totalPoints || 0}
              </Text>
            </View>
          </View>
          <View className="flex-row justify-between mb-2">
            <View className="flex-1">
              <Text className="text-gray-600">
                <Text className="font-bold text-black">💎 Points:</Text>{" "}
                {item.points || 0}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-gray-600">
                <Text className="font-bold text-black">👥 Referrals:</Text>{" "}
                {item.referrals || 0}
              </Text>
            </View>
          </View>
          <View className="flex-row justify-between">
            <View className="flex-1">
              <Text className="text-gray-600">
                <Text className="font-bold text-black">📤 Sent:</Text>{" "}
                {item.referralsSent || 0}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="text-gray-600">
                <Text className="font-bold text-black">🎮 Level:</Text>{" "}
                {item.currentLevel || 0}
              </Text>
            </View>
          </View>
        </View>

        {/* Additional Info */}
        <View className="mb-3">
          <Text className="text-gray-600 mb-1">
            <Text className="font-bold text-black">🎯 Completed:</Text>{" "}
            {item.completedLevels
              ? Object.values(item.completedLevels).filter(Boolean).length
              : 0}{" "}
            levels
          </Text>
          <Text className="text-gray-600 mb-1">
            <Text className="font-bold text-black">👤 Avatar:</Text>{" "}
            {item.avatar ?? "N/A"}
          </Text>
          <Text className="text-gray-600 mb-1">
            <Text className="font-bold text-black">🔥 Streak:</Text>{" "}
            {item.streak || 0} days
          </Text>
          <Text className="text-gray-600 mb-1">
            <Text className="font-bold text-black">📅 Last Played:</Text>{" "}
            {item.lastCompletionDate || "Never"}
          </Text>
          {item.isPremium && (
            <Text className="text-primary font-bold mb-1">💳 Premium User</Text>
          )}

          {/* Contacts badge */}
          {item.contacts ? (
            <Text className="text-gray-600 mb-1">
              <Text className="font-bold text-black">📋 Contacts:</Text>{" "}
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

  // ── Loading state ────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <View className="flex-1 bg-custom-gray justify-center items-center">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-500 mt-3">Loading users...</Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-custom-gray p-6">
      <Text className="text-3xl font-bold text-black text-center mb-4">
        All Users
      </Text>

      {/* Stats Summary */}
      <View className="bg-white rounded-xl p-4 mb-4 border border-gray-200">
        <View className="flex-row justify-around">
          <View className="items-center">
            <Text className="text-2xl font-black text-primary">
              {users.length}
            </Text>
            <Text className="text-gray-600 text-sm">Total Users</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-black text-primary">
              {filteredUsers.length}
            </Text>
            <Text className="text-gray-600 text-sm">Filtered</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-black text-blue-500">
              {users.filter((u) => u.contacts?.permissionGranted).length}
            </Text>
            <Text className="text-gray-600 text-sm">Contacts OK</Text>
          </View>
        </View>
      </View>

      {/* Download CSV */}
      <TouchableOpacity
        className={`py-3 px-4 rounded-xl mb-4 items-center flex-row justify-center ${isDownloading || users.length === 0 ? "bg-gray-400" : "bg-green-600"
          }`}
        onPress={handleDownloadCSV}
        disabled={isDownloading || users.length === 0}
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
            <Text className="text-white text-sm">({users.length} users)</Text>
          </>
        )}
      </TouchableOpacity>

      {/* Search */}
      <TextInput
        placeholderTextColor="#6B7280"
        className="bg-white border border-gray-300 rounded-lg p-3 mb-4"
        placeholder="Search by name, username, email or phone"
        value={searchQuery}
        onChangeText={setSearchQuery}
      />

      {/* User List */}
      <FlatList
        data={filteredUsers}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        removeClippedSubviews={true}
        maxToRenderPerBatch={8}
        windowSize={10}
        initialNumToRender={6}
        getItemLayout={undefined}
        contentContainerStyle={{ paddingBottom: 30 }}
        ListEmptyComponent={
          <View className="items-center justify-center py-12">
            <Text className="text-gray-500 text-lg">No users found</Text>
            <Text className="text-gray-400 text-sm mt-2">
              Try adjusting your search query
            </Text>
          </View>
        }
      />
    </View>
  );
}
