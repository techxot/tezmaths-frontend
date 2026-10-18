import { FontAwesome } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { get, ref } from "firebase/database";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

interface Contact {
  name: string;
  phone: string;
}

interface ContactsMeta {
  permissionGranted: boolean;
  totalCount: number;
  savedAt: number;
}

const getInitials = (name: string) => {
  const parts = name.trim().split(" ");
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

const AVATAR_COLORS = [
  "#F97316", "#8B5CF6", "#06B6D4",
  "#10B981", "#EF4444", "#F59E0B",
  "#3B82F6", "#EC4899",
];

const getAvatarColor = (name: string) =>
  AVATAR_COLORS[name.charCodeAt(0) % AVATAR_COLORS.length];

export default function UserContactsScreen() {
  const { isDark } = useTheme();
  const router = useRouter();
  const { userId, userName } = useLocalSearchParams<{
    userId: string;
    userName: string;
  }>();

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [meta, setMeta] = useState<ContactsMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [notFound, setNotFound] = useState(false);

  const loadContacts = async () => {
    if (!userId) return;
    try {
      let snap = await get(ref(database, `users/${userId}/contacts`));
      if (!snap.exists()) {
        snap = await get(ref(database, `users/${userId}/profile/contacts`));
      }
      if (snap.exists()) {
        const data = snap.val();
        setMeta({
          permissionGranted: data.permissionGranted ?? false,
          totalCount: data.totalCount ?? 0,
          savedAt: data.savedAt ?? 0,
        });
        const list: Contact[] = data.list
          ? Object.values(
              data.list as Record<string, { name: string; phone: string }>
            )
          : [];
        setContacts(list);
        setNotFound(false);
      } else {
        setMeta(null);
        setContacts([]);
        setNotFound(true);
      }
    } catch (e) {
      console.warn("UserContacts load error:", e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadContacts();
  }, [userId]);

  const onRefresh = () => {
    setRefreshing(true);
    loadContacts();
  };

  const filtered = search.trim()
    ? contacts.filter(
        (c) =>
          c.name.toLowerCase().includes(search.toLowerCase()) ||
          c.phone.includes(search)
      )
    : contacts;

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-white dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-500 dark:text-gray-400 mt-3 text-sm">Loading contacts...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-dark-bg" edges={["bottom"]}>
      {/* Header */}
      <View className="flex-row items-center px-4 py-3 border-b border-gray-200 dark:border-dark-border bg-white dark:bg-dark-surface">
        <TouchableOpacity
          onPress={() => router.back()}
          className="mr-3 p-1"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <FontAwesome name="arrow-left" size={18} color="#F97316" />
        </TouchableOpacity>
        <View className="flex-1">
          <Text className="text-lg font-black text-gray-900" numberOfLines={1}>
            {userName ?? "User"}'s Contacts
          </Text>
          <Text className="text-xs text-gray-400" numberOfLines={1}>
            {userId}
          </Text>
        </View>
      </View>

      {/* Meta Banner */}
      <View className="mx-4 mt-3 bg-orange-50 border border-orange-200 rounded-xl p-3">
        {meta ? (
          <View className="flex-row justify-between items-center flex-wrap gap-2">
            <View>
              <Text className="text-gray-500 dark:text-gray-400 text-xs">Permission</Text>
              <Text
                className={`font-bold text-sm ${
                  meta.permissionGranted ? "text-green-600" : "text-red-500"
                }`}
              >
                {meta.permissionGranted ? "✓ Granted" : "✗ Denied"}
              </Text>
            </View>
            <View>
              <Text className="text-gray-500 dark:text-gray-400 text-xs">Saved Contacts</Text>
              <Text className="font-bold text-sm text-gray-800 dark:text-gray-100">
                {meta.totalCount}
              </Text>
            </View>
            <View>
              <Text className="text-gray-500 dark:text-gray-400 text-xs">Last Synced</Text>
              <Text className="font-bold text-sm text-gray-800 dark:text-gray-100">
                {new Date(meta.savedAt).toLocaleDateString("en-IN")}
              </Text>
            </View>
          </View>
        ) : (
          <Text className="text-gray-500 dark:text-gray-400 text-sm text-center">
            No contact data saved yet for this user.
          </Text>
        )}
      </View>

      {/* Search */}
      {contacts.length > 0 && (
        <View className="px-4 pt-3 pb-1">
          <View className="flex-row items-center bg-gray-100 dark:bg-gray-700 rounded-xl px-3 py-2 gap-2">
            <FontAwesome name="search" size={14} color="#9CA3AF" />
            <TextInput
              className="flex-1 text-gray-800 dark:text-gray-100 text-sm"
              placeholder="Search by name or phone..."
              value={search}
              onChangeText={setSearch}
              clearButtonMode="while-editing"
            />
          </View>
          <Text className="text-gray-400 text-xs mt-1 pl-1">
            {filtered.length} contact{filtered.length !== 1 ? "s" : ""}
            {search ? " found" : " total"}
          </Text>
        </View>
      )}

      {/* Body */}
      {notFound || contacts.length === 0 ? (
        <View className="flex-1 justify-center items-center px-8">
          <Text className="text-5xl mb-4">📭</Text>
          <Text className="text-gray-700 font-bold text-lg text-center">
            No Contacts Stored
          </Text>
          <Text className="text-gray-400 text-sm text-center mt-2">
            {meta?.permissionGranted === false
              ? "This user denied contacts permission."
              : "User hasn't opened the Invite Friends feature yet."}
          </Text>
        </View>
      ) : filtered.length === 0 ? (
        <View className="flex-1 justify-center items-center">
          <Text className="text-gray-400 text-base">No results for "{search}"</Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(_, i) => i.toString()}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#25253A" : "#ffffff"} />
          }
          contentContainerStyle={{ paddingBottom: 40, paddingTop: 4 }}
          renderItem={({ item, index }) => (
            <View className="flex-row items-center px-4 py-3 border-b border-gray-100">
              {/* Index */}
              <Text className="text-gray-300 text-xs w-7">{index + 1}</Text>
              {/* Avatar */}
              <View
                className="w-9 h-9 rounded-full justify-center items-center mr-3"
                style={{ backgroundColor: getAvatarColor(item.name) }}
              >
                <Text className="text-white font-bold text-xs">
                  {getInitials(item.name)}
                </Text>
              </View>
              {/* Name + Phone */}
              <View className="flex-1">
                <Text
                  className="text-gray-900 font-semibold text-sm"
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                <Text className="text-gray-400 text-xs">{item.phone}</Text>
              </View>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}