// app/user/edit-profile.tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { get, ref, update } from "firebase/database";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

// Predefined avatar options
const avatarOptions = [
  { id: 0, source: require("../../assets/avatars/avatar1.jpg") },
  { id: 1, source: require("../../assets/avatars/avatar2.jpg") },
  { id: 2, source: require("../../assets/avatars/avatar3.jpg") },
  { id: 3, source: require("../../assets/avatars/avatar4.jpg") },
  { id: 4, source: require("../../assets/avatars/avatar5.jpg") },
  { id: 5, source: require("../../assets/avatars/avatar6.jpg") },
];

export default function EditProfileScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    fullName: "",
    avatar: 0, // Default to first avatar (0)
  });
  const [originalData, setOriginalData] = useState({
    fullName: "",
    avatar: 0,
  });

  useEffect(() => {
    loadUserData();
  }, []);

  const loadUserData = async () => {
    try {
      setLoading(true);
      const userId = auth.currentUser?.uid;
      if (!userId) {
        Alert.alert("Error", "No authenticated user found");
        router.push("/user/profile");
        return;
      }

      // L1: Try UserListenerService cache first (0 Firebase reads)
      const UserListenerService = (await import("../../utils/UserListenerService")).default;
      const cachedData = UserListenerService.getInstance().getLastData();
      
      if (cachedData && (cachedData.fullName || cachedData.avatar !== undefined)) {
        const avatarValue =
          typeof cachedData.avatar === "number"
            ? cachedData.avatar
            : parseInt(cachedData.avatar) || 0;
        const avatar = avatarValue >= 0 && avatarValue <= 5 ? avatarValue : 0;
        const userData = { fullName: cachedData.fullName || "", avatar };
        setFormData(userData);
        setOriginalData(userData);
        setLoading(false);
        return;
      }

      // L2: Fallback to Firebase (only if cache is empty)
      const userRef = ref(database, `users/${userId}/profile`);
      const snapshot = await get(userRef);

      if (snapshot.exists()) {
        const data = snapshot.val();
        const avatarValue =
          typeof data.avatar === "number"
            ? data.avatar
            : parseInt(data.avatar) || 0;
        const avatar = avatarValue >= 0 && avatarValue <= 5 ? avatarValue : 0;
        const userData = { fullName: data.fullName || "", avatar };
        setFormData(userData);
        setOriginalData(userData);
      }
    } catch (error) {
      Alert.alert("Error", "Failed to load profile data");
    } finally {
      setLoading(false);
    }
  };

  const validateForm = () => {
    if (!formData.fullName.trim()) {
      Alert.alert("Validation Error", "Full name is required");
      return false;
    }
    return true;
  };

  const handleSave = async () => {
    if (!validateForm()) return;

    setSaving(true);
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) {
        Alert.alert("Error", "No authenticated user found");
        return;
      }

      const userRef = ref(database, `users/${userId}/profile`);
      await update(userRef, {
        fullName: formData.fullName.trim(),
        avatar: formData.avatar,
      });

      const newFullName = formData.fullName.trim();
      const newAvatar = formData.avatar;

      // Update AsyncStorage cache immediately so all screens reflect change
      try {
        const storedUserData = await AsyncStorage.getItem("userData");
        let userData = {};
        if (storedUserData) {
          try { userData = JSON.parse(storedUserData); } catch { userData = {}; }
        }
        const updatedData = {
          ...userData,
          fullName: newFullName,
          avatar: newAvatar,
        };
        await AsyncStorage.setItem("userData", JSON.stringify(updatedData));
      } catch (storageError) {
        // Don't fail the entire operation if cache update fails
      }

      // Optimistically update UserListenerService in-memory cache and notify all screens instantly
      try {
        const UserListenerService = (await import("../../utils/UserListenerService")).default;
        UserListenerService.getInstance().updateProfileLocally({
          fullName: newFullName,
          avatar: newAvatar,
        });
      } catch (_) {}

      // Update DataManager in-memory store so synchronous reads reflect new data
      try {
        const { DataManager } = await import("../../utils/DataManager");
        const curData = DataManager.getUserData() || {};
        DataManager.setUserData({
          ...curData,
          fullName: newFullName,
          avatar: newAvatar,
        });
      } catch (_) {}

      Alert.alert("Success", "Profile updated successfully!", [
        { text: "OK", onPress: () => router.push("/user/profile") },
      ]);
    } catch (error) {
      Alert.alert("Error", "Failed to update profile. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarSelect = (avatarId: number) => {
    setFormData({
      ...formData,
      avatar: avatarId,
    });
  };

  const hasChanges = () => {
    return (
      formData.fullName !== originalData.fullName ||
      formData.avatar !== originalData.avatar
    );
  };

  const getCurrentAvatar = () => {
    return (
      avatarOptions.find((avatar) => avatar.id === formData.avatar)?.source ||
      avatarOptions[0].source
    );
  };

  if (loading) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center">
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-white dark:bg-dark-bg"
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView className="flex-1">
        {/* Header */}
        <View className="bg-white dark:bg-dark-bg px-4 pt-12 pb-6 border-b border-gray-200 dark:border-dark-border">
          <View className="flex-row justify-between items-center">
            <TouchableOpacity onPress={() => router.push("/user/profile")}>
              <Text className="text-primary font-semibold text-lg">Cancel</Text>
            </TouchableOpacity>
            <Text className="text-xl font-bold text-gray-900 dark:text-gray-50">Edit Profile</Text>
            <TouchableOpacity
              onPress={handleSave}
              disabled={saving}
              className={`px-4 py-2 rounded-lg ${
                hasChanges() && !saving ? "bg-primary" : "bg-gray-300 dark:bg-gray-700"
              }`}
            >
              <Text
                className={`font-semibold ${
                  hasChanges() && !saving ? "text-white" : "text-gray-500 dark:text-gray-400"
                }`}
              >
                {saving ? "Saving..." : "Save"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Form */}
        <View className="px-4 py-6">
          {/* Profile Picture Section */}
          <View className="items-center mb-8">
            <View className="w-24 h-24 bg-gray-200 dark:bg-gray-700 rounded-full justify-center items-center mb-4 border-2 border-primary">
              <Image
                source={getCurrentAvatar()}
                className="w-20 h-20 rounded-full"
                resizeMode="contain"
              />
            </View>
            <Text className="text-gray-600 dark:text-gray-300 text-sm mb-4">
              Select an avatar below
            </Text>

            {/* Avatar Selection Grid */}
            <View className="flex-row flex-wrap justify-center">
              {avatarOptions.map((avatar) => (
                <TouchableOpacity
                  key={avatar.id}
                  className={`m-2 p-1 rounded-full ${
                    formData.avatar === avatar.id
                      ? "border-2 border-primary"
                      : ""
                  }`}
                  onPress={() => handleAvatarSelect(avatar.id)}
                >
                  <Image
                    source={avatar.source}
                    className="w-16 h-16 rounded-full"
                    resizeMode="contain"
                  />
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* Form Fields */}
          <View className="space-y-6">
            {/* Full Name */}
            <View>
              <Text className="text-gray-700 dark:text-gray-300 font-semibold mb-2">
                Full Name
              </Text>
              <TextInput
                className="border border-gray-300 dark:border-dark-border rounded-xl px-4 py-3 text-gray-900 dark:text-gray-50 bg-white dark:bg-dark-surface"
                value={formData.fullName}
                onChangeText={(text) =>
                  setFormData({ ...formData, fullName: text })
                }
                placeholder="Enter your full name"
                placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
              />
            </View>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
