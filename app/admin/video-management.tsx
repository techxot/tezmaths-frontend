import { FontAwesome } from "@expo/vector-icons";
import { get, push, ref, remove, runTransaction, set, update } from "firebase/database";
import React, { useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import YoutubePlayer from "react-native-youtube-iframe";
import { database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

const MAX_CHARACTER_LIMIT = 120;
const MESSAGE_DISPLAY_DURATION = 3000;

interface Video {
  id: string;
  name: string;
  description: string;
  videoId: string;
  timestamp: number;
  locked?: boolean;
  lockType?: "free" | "ad" | "subscription"
}

export default function VideoManagement() {
  const { isDark } = useTheme();
  const [videoName, setVideoName] = useState("");
  const [description, setDescription] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [uploadedVideos, setUploadedVideos] = useState<Video[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState<Record<string, boolean>>({});
  const [videosSectionLocked, setVideosSectionLocked] = useState(false);

  useEffect(() => {
    fetchVideosFromFirebase();
    fetchVideosSectionLockStatus();
  }, []);

  useEffect(() => {
    if (errorMessage || successMessage) {
      const timer = setTimeout(() => {
        setErrorMessage("");
        setSuccessMessage("");
      }, MESSAGE_DISPLAY_DURATION);
      return () => clearTimeout(timer);
    }
  }, [errorMessage, successMessage]);

  const fetchVideosFromFirebase = async () => {
    try {
      const videosRef = ref(database, "videos");
      const videosSnapshot = await get(videosRef);

      if (videosSnapshot.exists()) {
        const videosData = videosSnapshot.val();
        const videoList: Video[] = Object.keys(videosData)
          .map((key) => ({
            id: key,
            ...videosData[key],
          }))
          .reverse();
        setUploadedVideos(videoList);
      }
    } catch (error) {
      console.error("Error fetching videos:", error);
      setErrorMessage("Failed to fetch videos");
    }
  };

  const fetchVideosSectionLockStatus = async () => {
    try {
      const lockRef = ref(database, "videosSectionLocked");
      const snapshot = await get(lockRef);

      if (snapshot.exists()) {
        setVideosSectionLocked(snapshot.val());
      }
    } catch (error) {
      console.error("Error fetching lock status:", error);
    }
  };

  const getYoutubeVideoId = (url: string) => {
    const match = url.match(
      /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/
    );
    return match ? match[1] : null;
  };

  const uploadVideo = async () => {
    setErrorMessage("");
    setSuccessMessage("");

    if (!videoName.trim() || !description.trim() || !videoUrl.trim()) {
      setErrorMessage("All fields are required");
      return;
    }

    if (
      videoName.length > MAX_CHARACTER_LIMIT ||
      description.length > MAX_CHARACTER_LIMIT
    ) {
      setErrorMessage(
        `Name and description must be under ${MAX_CHARACTER_LIMIT} characters`
      );
      return;
    }

    const videoId = getYoutubeVideoId(videoUrl);
    if (!videoId) {
      setErrorMessage("Invalid YouTube URL");
      return;
    }

    try {
      const newVideoRef = push(ref(database, "videos"));
      await set(newVideoRef, {
        name: videoName.trim(),
        description: description.trim(),
        videoId,
        timestamp: Date.now(),
        locked: false,
        lockType: "free",
      });

      // Update video counter
      runTransaction(ref(database, "_counts/videos"), (current) => (current || 0) + 1).catch(() => {});

      const newVideo: Video = {
        id: newVideoRef.key!,
        name: videoName.trim(),
        description: description.trim(),
        videoId,
        timestamp: Date.now(),
        locked: false,
        lockType: "free",
      };


      setUploadedVideos((prev) => [newVideo, ...prev]);
      setVideoName("");
      setDescription("");
      setVideoUrl("");

      // Invalidate server video cache so clients get fresh data immediately
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("videos").catch(() => {});

      setSuccessMessage("Video uploaded successfully!");
    } catch (error) {
      console.error("Error uploading video:", error);
      setErrorMessage("Failed to upload video. Please try again.");
    }
  };

  const handleToggleSectionLock = async () => {
    try {
      const lockRef = ref(database, "videosSectionLocked");
      const newLockStatus = !videosSectionLocked;

      await set(lockRef, newLockStatus);
      setVideosSectionLocked(newLockStatus);

      setSuccessMessage(
        `Videos section ${newLockStatus ? "locked" : "unlocked"} successfully!`
      );
    } catch (error) {
      console.error("Error toggling section lock:", error);
      setErrorMessage("Failed to update videos section lock status");
    }
  };

  const handleDeletePress = (videoId: string, videoName: string) => {
    if (deleteConfirm[videoId]) {
      Alert.alert(
        "Delete Video",
        `Are you sure you want to delete "${videoName}"?`,
        [
          {
            text: "Cancel",
            style: "cancel",
            onPress: () =>
              setDeleteConfirm((prev) => ({ ...prev, [videoId]: false })),
          },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => deleteVideo(videoId),
          },
        ]
      );
    } else {
      setDeleteConfirm((prev) => ({ ...prev, [videoId]: true }));
      setTimeout(() => {
        setDeleteConfirm((prev) => ({ ...prev, [videoId]: false }));
      }, 3000);
    }
  };

  const deleteVideo = async (videoId: string) => {
    try {
      const videoRef = ref(database, `videos/${videoId}`);
      await remove(videoRef);

      // Update video counter
      runTransaction(ref(database, "_counts/videos"), (current) => Math.max(0, (current || 0) - 1)).catch(() => {});

      setUploadedVideos((prevVideos) =>
        prevVideos.filter((video) => video.id !== videoId)
      );

      setDeleteConfirm((prev) => ({ ...prev, [videoId]: false }));
      setSuccessMessage("Video deleted successfully!");
    } catch (error) {
      console.error("Error deleting video:", error);
      setErrorMessage("Failed to delete video");
    }
  };

  const handleToggleVideoLock = async (videoId: string, currentLocked: boolean) => {
    try {
      const newLocked = !currentLocked;
      const newLockType = newLocked ? "subscription" : "free";

      await update(ref(database, `videos/${videoId}`), {
        locked: newLocked,
        lockType: newLockType,
      });

      setUploadedVideos((prev) =>
        prev.map((v) =>
          v.id === videoId
            ? { ...v, locked: newLocked, lockType: newLockType }
            : v
        )
      );
      setSuccessMessage(`Video ${newLocked ? "locked" : "unlocked"} successfully!`);
    } catch (error) {
      setErrorMessage("Failed to toggle video lock");
    }
  };

  const renderVideoItem = ({ item }: { item: Video }) => (
    <View className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-4 border border-gray-200 dark:border-dark-border">
      {/* Video Header */}
      <View className="flex-row justify-between items-start mb-3">
        <View className="flex-1 pr-3">
          <Text
            className="text-lg font-semibold text-black dark:text-gray-50"
            numberOfLines={2}
          >
            {item.name}
          </Text>
          <Text className="text-sm text-gray-600 dark:text-gray-300 leading-5" numberOfLines={3}>
            {item.description}
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => handleDeletePress(item.id, item.name)}
          className={`p-3 rounded-xl ${deleteConfirm[item.id] ? "bg-green-500" : "bg-red-500"
            }`}
        >
          <FontAwesome
            name={deleteConfirm[item.id] ? "check" : "trash"}
            size={18}
            color="white"
          />
        </TouchableOpacity>
      </View>

      {/* YouTube Player */}
      <View className="mb-3">
        <Text className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
          Watch Video:
        </Text>

        <View className="rounded-xl overflow-hidden border border-gray-200 dark:border-dark-border bg-black">
          <YoutubePlayer
            height={200}
            play={false}
            videoId={item.videoId}
            onError={(error) => console.warn("YouTube Player Error:", error)}
          />
        </View>

        <View className="bg-light-orange dark:bg-dark-surface px-4 py-2 rounded-b-lg border-t border-orange-200 dark:border-dark-border">
          <Text className="text-xs text-gray-600 dark:text-gray-400 font-medium text-center">
            Video plays directly in the app - Tap fullscreen for better experience
          </Text>
        </View>
      </View>

      {/* Video Details */}
      <View className="bg-custom-gray dark:bg-gray-800 p-3 rounded-lg">
        <View className="flex-row items-center justify-between mb-2">
          <Text className="text-xs font-medium text-gray-600 dark:text-gray-300 uppercase tracking-wide">
            Video Details
          </Text>
        </View>

        <View className="flex-row items-center mb-1">
          <FontAwesome name="play" size={12} color="#6B7280" />
          <Text className="text-xs text-gray-600 dark:text-gray-300 ml-2">
            Video ID: {item.videoId}
          </Text>
        </View>

        <View className="flex-row items-center">
          <FontAwesome name="calendar" size={12} color="#6B7280" />
          <Text className="text-xs text-gray-600 dark:text-gray-300 ml-2">
            Added: {new Date(item.timestamp).toLocaleDateString()}
          </Text>
        </View>
      </View>

      {deleteConfirm[item.id] && (
        <Text className="text-red-500 text-sm text-center mt-3 bg-red-50 py-2 rounded-lg">
          Tap delete again to confirm
        </Text>
      )}

      {/* Per-video lock toggle */}
      <View className="bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mt-3 flex-row items-center justify-between">
        <View className="flex-row items-center">
          <FontAwesome
            name={item.locked ? "lock" : "unlock"}
            size={16}
            color={item.locked ? "#EF4444" : "#10B981"}
          />
          <Text className="ml-2 font-semibold text-gray-700 dark:text-gray-200">
            {item.locked ? "Locked (subscription)" : "Unlocked (free)"}
          </Text>
        </View>
        <Switch
          value={!item.locked}
          onValueChange={() => handleToggleVideoLock(item.id, item.locked ?? false)}
          trackColor={{ false: "#EF4444", true: "#10B981" }}
          thumbColor="#fff"
        />
      </View>

    </View>
  );

  return (
    <View className="flex-1 bg-custom-gray dark:bg-dark-bg">
      <ScrollView showsVerticalScrollIndicator={false} className="flex-1">
        {/* Page Header */}
        <View className="p-6">
          <Text className="text-3xl font-bold text-black dark:text-gray-50 text-center mb-2">
            Video Management
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 text-center mb-8">
            Add and manage YouTube videos with lock controls
          </Text>
        </View>

        {/* Global Videos Section Lock/Unlock */}
        <View className="bg-white dark:bg-dark-surface mx-5 p-6 rounded-2xl shadow-sm border-2 border-primary mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4 text-center">
            Videos Section Access Control
          </Text>

          <View className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl mb-4">
            <View className="flex-row items-center justify-between">
              <View className="flex-1 mr-4">
                <View className="flex-row items-center mb-2">
                  <FontAwesome
                    name={videosSectionLocked ? "lock" : "unlock"}
                    size={20}
                    color={videosSectionLocked ? "#EF4444" : "#10B981"}
                  />
                  <Text className="ml-2 font-bold text-gray-800 dark:text-gray-100 text-lg">
                    Videos Section
                  </Text>
                </View>
                <Text className="text-sm text-gray-600 dark:text-gray-300">
                  {videosSectionLocked
                    ? "🔒 All videos are locked - Users need subscription"
                    : "🔓 All videos are unlocked - Available to everyone"}
                </Text>
              </View>
              <Switch
                value={!videosSectionLocked}
                onValueChange={handleToggleSectionLock}
                trackColor={{ false: "#EF4444", true: "#10B981" }}
                thumbColor="#fff"
                style={{ transform: [{ scaleX: 1.2 }, { scaleY: 1.2 }] }}
              />
            </View>
          </View>

          <View className="bg-blue-50 dark:bg-blue-900/30 p-3 rounded-lg border border-blue-200 dark:border-blue-700">
            <Text className="text-xs text-blue-700 dark:text-blue-300 text-center">
              💡 This controls access to the entire videos section. When locked, users will need a subscription to view any videos.
            </Text>
          </View>
        </View>

        {/* Upload Form */}
        <View className="bg-white dark:bg-dark-surface mx-5 p-6 rounded-2xl shadow-sm border border-gray-200 dark:border-dark-border mb-6">
          <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200 mb-4">
            Add New Video
          </Text>

          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
              Video Name
            </Text>
            <TextInput
              className="bg-white dark:bg-dark-surface border border-gray-300 dark:border-dark-border rounded-lg p-3"
              placeholder="Enter video name"
              placeholderTextColor="#6B7280"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              value={videoName}
              onChangeText={(text) =>
                setVideoName(text.slice(0, MAX_CHARACTER_LIMIT))
              }
            />
            <Text className="text-xs text-gray-600 dark:text-gray-300 text-right mt-1">
              {videoName.length}/{MAX_CHARACTER_LIMIT}
            </Text>
          </View>

          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
              Description
            </Text>
            <TextInput
              className="bg-white dark:bg-dark-surface border border-gray-300 dark:border-dark-border rounded-lg p-3 h-24"
              placeholder="Enter video description"
              placeholderTextColor="#6B7280"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              value={description}
              onChangeText={(text) =>
                setDescription(text.slice(0, MAX_CHARACTER_LIMIT))
              }
              multiline
              numberOfLines={4}
              textAlignVertical="top"
            />
            <Text className="text-xs text-gray-600 dark:text-gray-300 text-right mt-1">
              {description.length}/{MAX_CHARACTER_LIMIT}
            </Text>
          </View>

          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
              YouTube URL
            </Text>
            <TextInput
              className="bg-white dark:bg-dark-surface border border-gray-300 dark:border-dark-border rounded-lg p-3"
              placeholder="https://www.youtube.com/watch?v=..."
              placeholderTextColor="#6B7280"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              value={videoUrl}
              onChangeText={setVideoUrl}
              keyboardType="url"
              autoCapitalize="none"
            />
          </View>

          {errorMessage ? (
            <View className="flex-row items-center mb-4 px-3 py-2 bg-red-50 rounded-lg">
              <FontAwesome
                name="exclamation-circle"
                size={16}
                color="#EF4444"
              />
              <Text className="text-red-600 text-sm ml-2 flex-1">
                {errorMessage}
              </Text>
            </View>
          ) : null}

          {successMessage ? (
            <View className="flex-row items-center mb-4 px-3 py-2 bg-green-50 rounded-lg">
              <FontAwesome name="check-circle" size={16} color="#10B981" />
              <Text className="text-green-600 text-sm ml-2 flex-1">
                {successMessage}
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            className="bg-primary py-3 px-6 rounded-xl flex-row items-center justify-center"
            onPress={uploadVideo}
          >
            <FontAwesome name="upload" size={18} color="white" />
            <Text className="text-white font-medium text-lg ml-2">
              Upload Video
            </Text>
          </TouchableOpacity>
        </View>

        {/* Uploaded Videos List */}
        <View className="mx-5 mb-6">
          <View className="flex-row items-center justify-between mb-4">
            <Text className="text-xl font-semibold text-gray-700 dark:text-gray-200">
              Uploaded Videos
            </Text>
            <View className="bg-primary px-3 py-1 rounded-full">
              <Text className="text-white text-sm font-medium">
                {uploadedVideos.length}
              </Text>
            </View>
          </View>

          {uploadedVideos.length > 0 ? (
            <FlatList
              data={uploadedVideos}
              keyExtractor={(item) => item.id}
              renderItem={renderVideoItem}
              scrollEnabled={false}
              showsVerticalScrollIndicator={false}
            />
          ) : (
            <View className="bg-white dark:bg-dark-surface p-6 rounded-2xl border border-gray-200 dark:border-dark-border items-center">
              <FontAwesome name="video-camera" size={48} color="#D1D5DB" />
              <Text className="text-lg font-semibold text-black dark:text-gray-50 mt-4 mb-2">
                No videos yet
              </Text>
              <Text className="text-gray-600 dark:text-gray-300 text-center">
                Upload your first YouTube video to get started
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
