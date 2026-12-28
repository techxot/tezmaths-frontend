import { FontAwesome } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { get, push, ref, remove, update } from "firebase/database";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as XLSX from "xlsx";
import { database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

type TabType = "topics" | "content";

interface StudyTopic {
  id: string;
  name: string;
  icon: string;
  order: number;
  enabled: boolean;
  showAnswers: boolean; // Eye toggle for answers
}

interface StudyContent {
  id: string;
  topicId: string;
  type: "excel" | "video";
  title: string;
  data?: any; // For Excel data
  videoId?: string; // For video reference
  timestamp: number;
}

export default function StudyWallManagement() {
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<TabType>("topics");
  const [loading, setLoading] = useState(true);

  // Topics
  const [topics, setTopics] = useState<StudyTopic[]>([]);
  const [showTopicModal, setShowTopicModal] = useState(false);
  const [editingTopic, setEditingTopic] = useState<StudyTopic | null>(null);
  const [topicName, setTopicName] = useState("");
  const [topicIcon, setTopicIcon] = useState("");
  const [topicOrder, setTopicOrder] = useState("");
  const [topicEnabled, setTopicEnabled] = useState(true);
  const [topicShowAnswers, setTopicShowAnswers] = useState(true);

  // Content
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [contents, setContents] = useState<StudyContent[]>([]);
  const [showContentModal, setShowContentModal] = useState(false);
  const [contentType, setContentType] = useState<"excel" | "video">("excel");
  const [contentTitle, setContentTitle] = useState("");
  const [excelData, setExcelData] = useState<any>(null);
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [availableVideos, setAvailableVideos] = useState<any[]>([]);

  useEffect(() => {
    loadTopics();
    loadVideos();
  }, []);

  useEffect(() => {
    if (selectedTopic) {
      loadContents(selectedTopic);
    }
  }, [selectedTopic]);

  const loadTopics = async () => {
    try {
      setLoading(true);
      const topicsRef = ref(database, "studyTopics");
      const snapshot = await get(topicsRef);

      if (snapshot.exists()) {
        const data = snapshot.val();
        const topicsList: StudyTopic[] = Object.entries(data)
          .map(([id, t]: [string, any]) => ({
            id,
            name: t.name || "",
            icon: t.icon || "📚",
            order: t.order || 0,
            enabled: t.enabled !== false,
            showAnswers: t.showAnswers !== false,
          }))
          .sort((a, b) => a.order - b.order);

        setTopics(topicsList);
      }
    } catch (error) {
      console.error("Error loading topics:", error);
    } finally {
      setLoading(false);
    }
  };

  const loadVideos = async () => {
    try {
      const videosRef = ref(database, "videos");
      const snapshot = await get(videosRef);

      if (snapshot.exists()) {
        const data = snapshot.val();
        const videosList = Object.entries(data).map(([id, v]: [string, any]) => ({
          id,
          name: v.name,
          videoId: v.videoId,
        }));
        setAvailableVideos(videosList);
      }
    } catch (error) {
      console.error("Error loading videos:", error);
    }
  };

  const loadContents = async (topicId: string) => {
    try {
      const contentsRef = ref(database, `studyContents/${topicId}`);
      const snapshot = await get(contentsRef);

      if (snapshot.exists()) {
        const data = snapshot.val();
        const contentsList: StudyContent[] = Object.entries(data).map(
          ([id, c]: [string, any]) => ({
            id,
            topicId,
            type: c.type,
            title: c.title,
            data: c.data,
            videoId: c.videoId,
            timestamp: c.timestamp,
          })
        );
        setContents(contentsList);
      } else {
        setContents([]);
      }
    } catch (error) {
      console.error("Error loading contents:", error);
    }
  };

  // Topic Management
  const handleAddTopic = () => {
    setEditingTopic(null);
    setTopicName("");
    setTopicIcon("📚");
    setTopicOrder("");
    setTopicEnabled(true);
    setTopicShowAnswers(true);
    setShowTopicModal(true);
  };

  const handleEditTopic = (topic: StudyTopic) => {
    setEditingTopic(topic);
    setTopicName(topic.name);
    setTopicIcon(topic.icon);
    setTopicOrder(topic.order.toString());
    setTopicEnabled(topic.enabled);
    setTopicShowAnswers(topic.showAnswers);
    setShowTopicModal(true);
  };

  const handleSaveTopic = async () => {
    try {
      if (!topicName || !topicIcon || !topicOrder) {
        Alert.alert("Error", "Please fill all fields");
        return;
      }

      const topicId = editingTopic
        ? editingTopic.id
        : topicName.toLowerCase().replace(/\s/g, "_");
      const topicRef = ref(database, `studyTopics/${topicId}`);

      await update(topicRef, {
        name: topicName,
        icon: topicIcon,
        order: parseInt(topicOrder),
        enabled: topicEnabled,
        showAnswers: topicShowAnswers,
      });

      setShowTopicModal(false);
      await loadTopics();
      // Invalidate study wall cache
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("studyWall").catch(() => {});
      Alert.alert("Success", "Topic saved successfully");
    } catch (error) {
      console.error("Error saving topic:", error);
      Alert.alert("Error", "Failed to save topic");
    }
  };

  const handleDeleteTopic = (topicId: string) => {
    Alert.alert(
      "Delete Topic",
      "Are you sure? This will delete all content too.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await remove(ref(database, `studyTopics/${topicId}`));
              await remove(ref(database, `studyContents/${topicId}`));
              await loadTopics();
              Alert.alert("Success", "Topic deleted");
            } catch (error) {
              Alert.alert("Error", "Failed to delete topic");
            }
          },
        },
      ]
    );
  };

  const handleToggleShowAnswers = async (topicId: string, currentValue: boolean) => {
    try {
      const topicRef = ref(database, `studyTopics/${topicId}`);
      await update(topicRef, {
        showAnswers: !currentValue,
      });
      await loadTopics();
      Alert.alert("Success", `Answers ${!currentValue ? "visible" : "hidden"}`);
    } catch (error) {
      Alert.alert("Error", "Failed to toggle answers visibility");
    }
  };

  // Content Management
  const handleAddContent = () => {
    if (!selectedTopic) {
      Alert.alert("Error", "Please select a topic first");
      return;
    }
    setContentTitle("");
    setExcelData(null);
    setSelectedVideoId("");
    setContentType("excel");
    setShowContentModal(true);
  };

  const handlePickExcel = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          "application/vnd.ms-excel",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ],
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const file = result.assets[0];
      const fileContent = await FileSystem.readAsStringAsync(file.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });

      const workbook = XLSX.read(fileContent, { type: "base64" });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      const data = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

      setExcelData(data);
      Alert.alert("Success", "Excel file loaded successfully");
    } catch (error) {
      console.error("Error picking Excel:", error);
      Alert.alert("Error", "Failed to load Excel file");
    }
  };

  const handleSaveContent = async () => {
    try {
      if (!contentTitle || !selectedTopic) {
        Alert.alert("Error", "Please enter a title");
        return;
      }

      if (contentType === "excel" && !excelData) {
        Alert.alert("Error", "Please upload an Excel file");
        return;
      }

      if (contentType === "video" && !selectedVideoId) {
        Alert.alert("Error", "Please select a video");
        return;
      }

      const contentId = Date.now().toString();
      const contentRef = ref(
        database,
        `studyContents/${selectedTopic}/${contentId}`
      );

      const contentData: any = {
        type: contentType,
        title: contentTitle,
        timestamp: Date.now(),
      };

      if (contentType === "excel") {
        contentData.data = excelData;
      } else {
        contentData.videoId = selectedVideoId;
      }

      await update(contentRef, contentData);

      setShowContentModal(false);
      await loadContents(selectedTopic);
      Alert.alert("Success", "Content added successfully");
    } catch (error) {
      console.error("Error saving content:", error);
      Alert.alert("Error", "Failed to save content");
    }
  };

  const handleDeleteContent = (topicId: string, contentId: string) => {
    Alert.alert(
      "Delete Content",
      "Are you sure you want to delete this content?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await remove(
                ref(database, `studyContents/${topicId}/${contentId}`)
              );
              await loadContents(topicId);
              Alert.alert("Success", "Content deleted");
            } catch (error) {
              Alert.alert("Error", "Failed to delete content");
            }
          },
        },
      ]
    );
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-custom-gray dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F97316" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-custom-gray dark:bg-dark-bg">
      {/* Header */}
      <View className="p-6 bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <Text className="text-3xl font-bold text-black dark:text-gray-50 text-center">
          Study Wall Management
        </Text>
      </View>

      {/* Tab Buttons */}
      <View className="flex-row bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "topics" ? "border-b-2 border-primary" : ""
            }`}
          onPress={() => setActiveTab("topics")}
        >
          <Text
            className={`text-center font-semibold ${activeTab === "topics" ? "text-primary" : "text-gray-600 dark:text-gray-300"
              }`}
          >
            Topics
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "content" ? "border-b-2 border-primary" : ""
            }`}
          onPress={() => setActiveTab("content")}
        >
          <Text
            className={`text-center font-semibold ${activeTab === "content" ? "text-primary" : "text-gray-600 dark:text-gray-300"
              }`}
          >
            Content
          </Text>
        </TouchableOpacity>
      </View>

      {/* Topics Tab */}
      {activeTab === "topics" && (
        <View className="flex-1">
          <View className="p-4 flex-row justify-between items-center border-b border-gray-200 dark:border-dark-border">
            <Text className="text-lg text-black dark:text-gray-50 font-bold">Topics ({topics.length})</Text>
            <TouchableOpacity
              className="bg-primary px-4 py-2 rounded-lg"
              onPress={handleAddTopic}
            >
              <Text className="text-white font-bold">+ Add Topic</Text>
            </TouchableOpacity>
          </View>

          <ScrollView className="flex-1 p-4">
            {topics.map((topic) => (
              <View
                key={topic.id}
                className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-3 border border-gray-200 dark:border-dark-border"
              >
                <View className="flex-row items-center justify-between mb-3">
                  <View className="flex-row items-center flex-1">
                    <Text className="text-3xl mr-3">{topic.icon}</Text>
                    <View className="flex-1">
                      <Text className="text-lg text-black dark:text-gray-50 font-bold">{topic.name}</Text>
                      <Text className="text-sm text-gray-500 dark:text-gray-400 dark:text-gray-400">
                        Order: {topic.order}
                      </Text>
                    </View>
                  </View>
                  <View
                    className={`px-3 py-1 rounded-full ${topic.enabled ? "bg-green-100" : "bg-red-100"
                      }`}
                  >
                    <Text
                      className={`text-xs font-bold ${topic.enabled ? "text-green-700" : "text-red-700"
                        }`}
                    >
                      {topic.enabled ? "Enabled" : "Disabled"}
                    </Text>
                  </View>
                </View>

                {/* Eye Toggle for Answers */}
                <View className="bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-3">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center">
                      <FontAwesome
                        name={topic.showAnswers ? "eye" : "eye-slash"}
                        size={16}
                        color={topic.showAnswers ? "#10B981" : "#EF4444"}
                      />
                      <Text className="ml-2 font-semibold text-gray-700 dark:text-gray-200">
                        Show Answers
                      </Text>
                    </View>
                    <Switch
                      value={topic.showAnswers}
                      onValueChange={() =>
                        handleToggleShowAnswers(topic.id, topic.showAnswers)
                      }
                      trackColor={{ false: "#EF4444", true: "#10B981" }}
                      thumbColor="#fff"
                    />
                  </View>
                </View>

                <View className="flex-row gap-2">
                  <TouchableOpacity
                    className="flex-1 bg-blue-500 py-2 rounded-lg"
                    onPress={() => handleEditTopic(topic)}
                  >
                    <Text className="text-white text-center font-semibold">
                      Edit
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="flex-1 bg-red-500 py-2 rounded-lg"
                    onPress={() => handleDeleteTopic(topic.id)}
                  >
                    <Text className="text-white text-center font-semibold">
                      Delete
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Content Tab */}
      {activeTab === "content" && (
        <View className="flex-1">
          <View className="p-4 border-b border-gray-200 dark:border-dark-border">
            <Text className="text-sm font-semibold text-black dark:text-gray-50 mb-2">Select Topic:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-2">
                {topics.map((topic) => (
                  <TouchableOpacity
                    key={topic.id}
                    className={`px-4 py-2 rounded-full border-2 ${selectedTopic === topic.id
                        ? "bg-primary border-primary"
                        : "bg-white dark:bg-dark-surface border-gray-300 dark:border-dark-border"
                      }`}
                    onPress={() => setSelectedTopic(topic.id)}
                  >
                    <Text
                      className={`font-semibold ${selectedTopic === topic.id
                          ? "text-white"
                          : "text-gray-700 dark:text-gray-200"
                        }`}
                    >
                      {topic.icon} {topic.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>

          {selectedTopic && (
            <>
              <View className="p-4 flex-row justify-between items-center border-b border-gray-200 dark:border-dark-border">
                <Text className="text-lg text-black dark:text-gray-50 font-bold">
                  Content ({contents.length})
                </Text>
                <TouchableOpacity
                  className="bg-primary px-4 py-2 rounded-lg"
                  onPress={handleAddContent}
                >
                  <Text className="text-white font-bold">+ Add Content</Text>
                </TouchableOpacity>
              </View>

              <ScrollView className="flex-1 p-4">
                {contents.map((content) => (
                  <View
                    key={content.id}
                    className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-3 border border-gray-200 dark:border-dark-border"
                  >
                    <View className="flex-row items-center justify-between mb-2">
                      <View className="flex-1">
                        <Text className="text-lg font-bold text-black dark:text-gray-50">
                          {content.title}
                        </Text>
                        <View className="flex-row items-center mt-1">
                          <View
                            className={`px-2 py-1 rounded ${content.type === "excel"
                                ? "bg-green-100"
                                : "bg-blue-100"
                              }`}
                          >
                            <Text
                              className={`text-xs font-bold ${content.type === "excel"
                                  ? "text-green-700"
                                  : "text-blue-700"
                                }`}
                            >
                              {content.type === "excel" ? "📊 Excel" : "🎥 Video"}
                            </Text>
                          </View>
                          <Text className="text-xs text-gray-500 dark:text-gray-400 ml-2">
                            {new Date(content.timestamp).toLocaleDateString()}
                          </Text>
                        </View>
                      </View>
                    </View>

                    {content.type === "excel" && content.data && (
                      <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded mt-2">
                        <Text className="text-xs text-gray-600 dark:text-gray-300">
                          {content.data.length} rows of data
                        </Text>
                      </View>
                    )}

                    {content.type === "video" && content.videoId && (
                      <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded mt-2">
                        <Text className="text-xs text-gray-600 dark:text-gray-300">
                          Video ID: {content.videoId}
                        </Text>
                      </View>
                    )}

                    <TouchableOpacity
                      className="bg-red-500 py-2 rounded-lg mt-3"
                      onPress={() =>
                        handleDeleteContent(selectedTopic, content.id)
                      }
                    >
                      <Text className="text-white text-center font-semibold">
                        Delete
                      </Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            </>
          )}
        </View>
      )}

      {/* Topic Modal */}
      <Modal
        visible={showTopicModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowTopicModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6">
            <Text className="text-xl font-bold text-black dark:text-gray-50 mb-4">
              {editingTopic ? "Edit Topic" : "Add Topic"}
            </Text>

            <TextInput
              placeholderTextColor="#6B7280"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
              placeholder="Topic Name (e.g., Algebra)"
              value={topicName}
              onChangeText={setTopicName}
            />

            <TextInput
              placeholderTextColor="#6B7280"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
              placeholder="Icon (emoji, e.g., 📚)"
              value={topicIcon}
              onChangeText={setTopicIcon}
            />

            <TextInput
              placeholderTextColor="#6B7280"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
              placeholder="Order (e.g., 1)"
              value={topicOrder}
              onChangeText={setTopicOrder}
              keyboardType="numeric"
            />

            <View className="flex-row items-center justify-between mb-3 bg-gray-100 dark:bg-gray-700 p-4 rounded-xl">
              <Text className="font-semibold text-black dark:text-gray-50">Enabled</Text>
              <Switch value={topicEnabled} onValueChange={setTopicEnabled} />
            </View>

            <View className="flex-row items-center justify-between mb-4 bg-gray-100 dark:bg-gray-700 p-4 rounded-xl">
              <Text className="font-semibold text-black dark:text-gray-50">Show Answers (Eye Toggle)</Text>
              <Switch
                value={topicShowAnswers}
                onValueChange={setTopicShowAnswers}
              />
            </View>

            <View className="flex-row gap-3">
              <TouchableOpacity
                className="flex-1 bg-gray-300 py-3 rounded-xl"
                onPress={() => setShowTopicModal(false)}
              >
                <Text className="text-center font-bold text-gray-900">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="flex-1 bg-primary py-3 rounded-xl"
                onPress={handleSaveTopic}
              >
                <Text className="text-white text-center font-bold">Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Content Modal */}
      <Modal
        visible={showContentModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowContentModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <ScrollView>
            <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6 mt-20">
              <Text className="text-xl font-bold text-black dark:text-gray-50 mb-4">Add Content</Text>

              <TextInput
                placeholderTextColor="#6B7280"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                placeholder="Content Title"
                value={contentTitle}
                onChangeText={setContentTitle}
              />

              <View className="flex-row gap-2 mb-4">
                <TouchableOpacity
                  className={`flex-1 py-3 rounded-xl ${contentType === "excel" ? "bg-primary" : "bg-gray-200"
                    }`}
                  onPress={() => setContentType("excel")}
                >
                  <Text
                    className={`text-center font-bold ${contentType === "excel" ? "text-white" : "text-gray-700 dark:text-gray-200"
                      }`}
                  >
                    📊 Excel
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className={`flex-1 py-3 rounded-xl ${contentType === "video" ? "bg-primary" : "bg-gray-200"
                    }`}
                  onPress={() => setContentType("video")}
                >
                  <Text
                    className={`text-center font-bold ${contentType === "video" ? "text-white" : "text-gray-700 dark:text-gray-200"
                      }`}
                  >
                    🎥 Video
                  </Text>
                </TouchableOpacity>
              </View>

              {contentType === "excel" && (
                <TouchableOpacity
                  className="bg-green-500 py-3 rounded-xl mb-3"
                  onPress={handlePickExcel}
                >
                  <Text className="text-white text-center font-bold">
                    {excelData ? "✓ Excel Loaded" : "📤 Upload Excel"}
                  </Text>
                </TouchableOpacity>
              )}

              {contentType === "video" && (
                <View className="mb-3">
                  <Text className="text-sm font-semibold mb-2 text-gray-900 dark:text-gray-50">
                    Select Video:
                  </Text>
                  <ScrollView
                    className="max-h-40"
                    showsVerticalScrollIndicator={true}
                  >
                    {availableVideos.map((video) => (
                      <TouchableOpacity
                        key={video.id}
                        className={`p-3 mb-2 rounded-xl ${selectedVideoId === video.videoId
                            ? "bg-primary"
                            : "bg-gray-100 dark:bg-gray-700"
                          }`}
                        onPress={() => setSelectedVideoId(video.videoId)}
                      >
                        <Text
                          className={`${selectedVideoId === video.videoId
                              ? "text-white font-bold"
                              : "text-gray-700 dark:text-gray-200"
                            }`}
                        >
                          {video.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              )}

              <View className="flex-row gap-3">
                <TouchableOpacity
                  className="flex-1 bg-gray-300 py-3 rounded-xl"
                  onPress={() => setShowContentModal(false)}
                >
                  <Text className="text-center font-bold text-gray-900">Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="flex-1 bg-primary py-3 rounded-xl"
                  onPress={handleSaveContent}
                >
                  <Text className="text-white text-center font-bold">Add</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
