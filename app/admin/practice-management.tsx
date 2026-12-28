import { Picker } from "@react-native-picker/picker";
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

// ─── Types ────────────────────────────────────────────────────────────────────

type TabType = "topics" | "questions" | "timers" | "levels";

interface Topic {
  id: string;
  name: string;
  symbol: string;
  order: number;
  enabled: boolean;
  lockType: "free" | "ad" | "subscription";
  lockIcon: string;
}

interface TimerDuration {
  id: string;
  value: number;
  label: string;
  lockType: "free" | "ad" | "premium";
  icon: string;
  enabled: boolean;
}

interface LevelSettings {
  level: number;
  questionsPerLevel: number;
  enabled: boolean;
}

interface PracticeQuestion {
  id?: string;
  question: string;
  answer: string;
  level: number;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PracticeManagement() {
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<TabType>("topics");
  const [topics, setTopics] = useState<Topic[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadLoading, setUploadLoading] = useState(false);

  // ── Topic Modal States ──────────────────────────────────────────────────────
  const [showTopicModal, setShowTopicModal] = useState(false);
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null);
  const [topicName, setTopicName] = useState("");
  const [topicSymbol, setTopicSymbol] = useState("");
  const [topicOrder, setTopicOrder] = useState("");
  const [topicEnabled, setTopicEnabled] = useState(true);
  const [topicLockType, setTopicLockType] = useState<"free" | "ad" | "subscription">("free");
  const [topicLockIcon, setTopicLockIcon] = useState("🔒");

  // ── Question States ─────────────────────────────────────────────────────────
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [questions, setQuestions] = useState<PracticeQuestion[]>([]);
  const [showQuestionModal, setShowQuestionModal] = useState(false);
  const [questionText, setQuestionText] = useState("");
  const [questionAnswer, setQuestionAnswer] = useState("");
  const [questionLevel, setQuestionLevel] = useState("1");

  // ── Timer Duration States ───────────────────────────────────────────────────
  const [timerDurations, setTimerDurations] = useState<TimerDuration[]>([]);
  const [showTimerModal, setShowTimerModal] = useState(false);
  const [editingTimer, setEditingTimer] = useState<TimerDuration | null>(null);
  const [timerValue, setTimerValue] = useState("");
  const [timerLabel, setTimerLabel] = useState("");
  const [timerLockType, setTimerLockType] = useState<"free" | "ad" | "premium">("free");
  const [timerIcon, setTimerIcon] = useState("");
  const [timerEnabled, setTimerEnabled] = useState(true);

  // ── Level Settings States ───────────────────────────────────────────────────
  const [levelSettings, setLevelSettings] = useState<LevelSettings[]>([]);
  const [showLevelSettingsModal, setShowLevelSettingsModal] = useState(false);
  const [editingLevel, setEditingLevel] = useState<LevelSettings | null>(null);
  const [levelNumber, setLevelNumber] = useState("");
  const [levelQuestionsCount, setLevelQuestionsCount] = useState("10");
  const [levelEnabled, setLevelEnabled] = useState(true);

  // ─── Init ───────────────────────────────────────────────────────────────────

  useEffect(() => {
    loadTopics();
    loadTimerDurations();
    loadLevelSettings();
  }, []);

  useEffect(() => {
    if (selectedTopic) loadQuestions(selectedTopic);
  }, [selectedTopic]);

  // ─── Load helpers ────────────────────────────────────────────────────────────

  const loadTopics = async () => {
    try {
      setLoading(true);
      const snapshot = await get(ref(database, "practiceTopics"));
      if (snapshot.exists()) {
        const data = snapshot.val();
        const topicsList: Topic[] = Object.entries(data)
          .map(([id, t]: [string, any]) => ({
            id,
            name: t.name || "",
            symbol: t.symbol || "",
            order: t.order || 0,
            enabled: t.enabled !== false,
            lockType: t.lockType || "free",
            lockIcon: t.lockIcon || "🔒",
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

  const loadTimerDurations = async () => {
    try {
      const snapshot = await get(ref(database, "practiceTimerDurations"));
      if (snapshot.exists()) {
        const data = snapshot.val();
        const timersList: TimerDuration[] = Object.entries(data)
          .map(([id, t]: [string, any]) => ({
            id,
            value: t.value || 0,
            label: t.label || "",
            lockType: t.lockType || "free",
            icon: t.icon || "",
            enabled: t.enabled !== false,
          }))
          .sort((a, b) => a.value - b.value);
        setTimerDurations(timersList);
      }
    } catch (error) {
      console.error("Error loading timer durations:", error);
    }
  };

  const loadLevelSettings = async () => {
    try {
      const snapshot = await get(ref(database, "practiceLevelSettings"));
      if (snapshot.exists()) {
        const data = snapshot.val();
        const settingsList: LevelSettings[] = Object.entries(data)
          .map(([id, s]: [string, any]) => ({
            level: s.level || parseInt(id),
            questionsPerLevel: s.questionsPerLevel || 10,
            enabled: s.enabled !== false,
          }))
          .sort((a, b) => a.level - b.level);
        setLevelSettings(settingsList);
      }
    } catch (error) {
      console.error("Error loading level settings:", error);
    }
  };

  const loadQuestions = async (topicId: string) => {
    try {
      const snapshot = await get(ref(database, `practiceQuestions/${topicId}`));
      if (snapshot.exists()) {
        const data = snapshot.val();
        const questionsList: PracticeQuestion[] = [];
        Object.entries(data).forEach(([levelKey, levelData]: [string, any]) => {
          const level = parseInt(levelKey.replace("level", ""));
          Object.entries(levelData).forEach(([qId, q]: [string, any]) => {
            questionsList.push({ id: qId, level, question: q.question, answer: q.answer });
          });
        });
        setQuestions(questionsList.sort((a, b) => a.level - b.level));
      } else {
        setQuestions([]);
      }
    } catch (error) {
      console.error("Error loading questions:", error);
    }
  };

  // ─── Excel Upload ────────────────────────────────────────────────────────────

  const handleExcelUpload = async () => {
    if (!selectedTopic) {
      Alert.alert("Error", "Please select a topic first");
      return;
    }

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel",
        ],
        copyToCacheDirectory: true,
      });

      if (result.canceled) return;

      setUploadLoading(true);

      const fileUri = result.assets[0].uri;
      const fileContent = await FileSystem.readAsStringAsync(fileUri, {
        encoding: FileSystem.EncodingType.Base64,
      });

      const workbook = XLSX.read(fileContent, { type: "base64" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const jsonData = XLSX.utils.sheet_to_json(firstSheet);

      if (!jsonData || jsonData.length === 0) {
        Alert.alert("Error", "Excel file is empty or invalid");
        setUploadLoading(false);
        return;
      }

      const parsedQuestions: { [level: string]: any } = {};
      let successCount = 0;
      let errorCount = 0;

      jsonData.forEach((row: any, index: number) => {
        try {
          const question = row["Question"] || row["question"];
          const answer = row["Answer"] || row["answer"];
          const level = parseInt(row["Level"] || row["level"] || "1");

          if (!question || !answer) {
            console.warn(`Row ${index + 1}: Missing question or answer`);
            errorCount++;
            return;
          }

          const levelKey = `level${level}`;
          if (!parsedQuestions[levelKey]) parsedQuestions[levelKey] = {};

          const questionId = push(
            ref(database, `practiceQuestions/${selectedTopic}/${levelKey}`)
          ).key;

          parsedQuestions[levelKey][questionId!] = {
            question: question.toString().trim(),
            answer: answer.toString().trim(),
          };

          successCount++;
        } catch (err) {
          console.error(`Error parsing row ${index + 1}:`, err);
          errorCount++;
        }
      });

      if (successCount === 0) {
        Alert.alert("Error", "No valid questions found. Please check the format.");
        setUploadLoading(false);
        return;
      }

      await update(ref(database, `practiceQuestions/${selectedTopic}`), parsedQuestions);

      Alert.alert(
        "Upload Successful",
        `${successCount} questions uploaded!${errorCount > 0 ? `\n${errorCount} rows had errors and were skipped.` : ""
        }`,
        [{ text: "OK", onPress: () => loadQuestions(selectedTopic) }]
      );
    } catch (error) {
      console.error("Error uploading Excel:", error);
      Alert.alert("Error", "Failed to upload Excel file. Please try again.");
    } finally {
      setUploadLoading(false);
    }
  };

  // ─── Topic CRUD ──────────────────────────────────────────────────────────────

  const handleAddTopic = () => {
    setEditingTopic(null);
    setTopicName("");
    setTopicSymbol("");
    setTopicOrder("");
    setTopicEnabled(true);
    setTopicLockType("free");
    setTopicLockIcon("🔒");
    setShowTopicModal(true);
  };

  const handleEditTopic = (topic: Topic) => {
    setEditingTopic(topic);
    setTopicName(topic.name);
    setTopicSymbol(topic.symbol);
    setTopicOrder(topic.order.toString());
    setTopicEnabled(topic.enabled);
    setTopicLockType(topic.lockType);
    setTopicLockIcon(topic.lockIcon);
    setShowTopicModal(true);
  };

  const handleSaveTopic = async () => {
    if (!topicName.trim() || !topicSymbol.trim() || !topicOrder.trim()) {
      Alert.alert("Error", "Please fill in all fields");
      return;
    }
    try {
      const topicData = {
        name: topicName,
        symbol: topicSymbol,
        order: parseInt(topicOrder),
        enabled: topicEnabled,
        lockType: topicLockType,
        lockIcon: topicLockIcon,
      };

      if (editingTopic) {
        await update(ref(database, `practiceTopics/${editingTopic.id}`), topicData);
        // Invalidate practice topics cache
        const { contentApi } = await import("../../utils/contentApi");
        contentApi.invalidate("practiceTopics").catch(() => {});
        Alert.alert("Success", "Topic updated successfully");
      } else {
        await update(push(ref(database, "practiceTopics")), topicData);
        // Invalidate practice topics cache
        const { contentApi } = await import("../../utils/contentApi");
        contentApi.invalidate("practiceTopics").catch(() => {});
        Alert.alert("Success", "Topic added successfully");
      }

      // Invalidate server cache so clients get fresh practice topics immediately
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("practiceTopics").catch(() => {});

      setShowTopicModal(false);
      loadTopics();
    } catch (error) {
      console.error("Error saving topic:", error);
      Alert.alert("Error", "Failed to save topic");
    }
  };

  const handleDeleteTopic = (topicId: string) => {
    Alert.alert(
      "Confirm Delete",
      "Delete this topic and all its questions?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await remove(ref(database, `practiceTopics/${topicId}`));
              await remove(ref(database, `practiceQuestions/${topicId}`));
              Alert.alert("Success", "Topic deleted successfully");
              loadTopics();
            } catch (error) {
              Alert.alert("Error", "Failed to delete topic");
            }
          },
        },
      ]
    );
  };

  // ─── Timer CRUD ──────────────────────────────────────────────────────────────

  const handleAddTimer = () => {
    setEditingTimer(null);
    setTimerValue("");
    setTimerLabel("");
    setTimerLockType("free");
    setTimerIcon("");
    setTimerEnabled(true);
    setShowTimerModal(true);
  };

  const handleEditTimer = (timer: TimerDuration) => {
    setEditingTimer(timer);
    setTimerValue(timer.value.toString());
    setTimerLabel(timer.label);
    setTimerLockType(timer.lockType);
    setTimerIcon(timer.icon);
    setTimerEnabled(timer.enabled);
    setShowTimerModal(true);
  };

  const handleSaveTimer = async () => {
    if (!timerValue.trim() || !timerLabel.trim()) {
      Alert.alert("Error", "Please fill in all required fields");
      return;
    }
    try {
      const timerData = {
        value: parseInt(timerValue),
        label: timerLabel,
        lockType: timerLockType,
        icon: timerIcon,
        enabled: timerEnabled,
      };

      if (editingTimer) {
        await update(ref(database, `practiceTimerDurations/${editingTimer.id}`), timerData);
        Alert.alert("Success", "Timer updated successfully");
      } else {
        await update(push(ref(database, "practiceTimerDurations")), timerData);
        Alert.alert("Success", "Timer added successfully");
      }

      setShowTimerModal(false);
      loadTimerDurations();
    } catch (error) {
      console.error("Error saving timer:", error);
      Alert.alert("Error", "Failed to save timer");
    }
  };

  const handleDeleteTimer = (timerId: string) => {
    Alert.alert(
      "Confirm Delete",
      "Are you sure you want to delete this timer?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await remove(ref(database, `practiceTimerDurations/${timerId}`));
              Alert.alert("Success", "Timer deleted successfully");
              loadTimerDurations();
            } catch (error) {
              Alert.alert("Error", "Failed to delete timer");
            }
          },
        },
      ]
    );
  };

  // ─── Level Settings CRUD ─────────────────────────────────────────────────────

  const handleAddLevelSettings = () => {
    setEditingLevel(null);
    setLevelNumber("");
    setLevelQuestionsCount("10");
    setLevelEnabled(true);
    setShowLevelSettingsModal(true);
  };

  const handleEditLevelSettings = (level: LevelSettings) => {
    setEditingLevel(level);
    setLevelNumber(level.level.toString());
    setLevelQuestionsCount(level.questionsPerLevel.toString());
    setLevelEnabled(level.enabled);
    setShowLevelSettingsModal(true);
  };

  const handleSaveLevelSettings = async () => {
    if (!levelNumber.trim()) {
      Alert.alert("Error", "Please enter a level number");
      return;
    }
    try {
      const levelData = {
        level: parseInt(levelNumber),
        questionsPerLevel: parseInt(levelQuestionsCount),
        enabled: levelEnabled,
      };
      await update(ref(database, `practiceLevelSettings/level${levelNumber}`), levelData);
      Alert.alert("Success", "Level settings saved successfully");

      // Invalidate appConfig cache (contains practiceLevelSettings)
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("appConfig").catch(() => {});

      setShowLevelSettingsModal(false);
      loadLevelSettings();
    } catch (error) {
      console.error("Error saving level settings:", error);
      Alert.alert("Error", "Failed to save level settings");
    }
  };

  const handleDeleteLevelSettings = (level: number) => {
    Alert.alert(
      "Confirm Delete",
      "Delete this level's settings?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await remove(ref(database, `practiceLevelSettings/level${level}`));
              Alert.alert("Success", "Level settings deleted successfully");
              loadLevelSettings();
            } catch (error) {
              Alert.alert("Error", "Failed to delete level settings");
            }
          },
        },
      ]
    );
  };

  // ─── Question CRUD ───────────────────────────────────────────────────────────

  const handleAddQuestion = () => {
    if (!selectedTopic) {
      Alert.alert("Error", "Please select a topic first");
      return;
    }
    setQuestionText("");
    setQuestionAnswer("");
    setQuestionLevel("1");
    setShowQuestionModal(true);
  };

  const handleSaveQuestion = async () => {
    if (!questionText.trim() || !questionAnswer.trim()) {
      Alert.alert("Error", "Please fill in all fields");
      return;
    }
    try {
      const levelKey = `level${questionLevel}`;
      const questionRef = push(ref(database, `practiceQuestions/${selectedTopic}/${levelKey}`));
      await update(questionRef, { question: questionText, answer: questionAnswer });
      Alert.alert("Success", "Question added successfully");

      // Invalidate practice questions cache for this topic
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("practiceQuestions", selectedTopic!).catch(() => {});

      setShowQuestionModal(false);
      loadQuestions(selectedTopic!);
    } catch (error) {
      console.error("Error saving question:", error);
      Alert.alert("Error", "Failed to save question");
    }
  };

  const handleDeleteQuestion = (question: PracticeQuestion) => {
    Alert.alert(
      "Confirm Delete",
      "Delete this question?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              const levelKey = `level${question.level}`;
              await remove(
                ref(database, `practiceQuestions/${selectedTopic}/${levelKey}/${question.id}`)
              );
              Alert.alert("Success", "Question deleted successfully");
              loadQuestions(selectedTopic!);
            } catch (error) {
              Alert.alert("Error", "Failed to delete question");
            }
          },
        },
      ]
    );
  };

  // ─── Lock badge helper ────────────────────────────────────────────────────────

  const getLockBadge = (lockType: string) => {
    switch (lockType) {
      case "ad": return { label: "📺 AD", bg: "bg-blue-100", text: "text-blue-700" };
      case "subscription":
      case "premium": return { label: "👑 PREMIUM", bg: "bg-purple-100", text: "text-custom-purple" };
      default: return { label: "✅ FREE", bg: "bg-green-100", text: "text-green-700" };
    }
  };

  // ─── Loading ─────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50 dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-600 dark:text-gray-300 mt-4">Loading...</Text>
      </View>
    );
  }

  // ─── Render ──────────────────────────────────────────────────────────────────

  return (
    <View className="flex-1 bg-gray-50 dark:bg-dark-bg">

      {/* Header */}
      <View className="bg-blue-600 pt-12 pb-6 px-6">
        <Text className="text-white text-3xl font-bold">Practice Management</Text>
        <Text className="text-blue-100 mt-1">Manage topics, questions, timers & levels</Text>
      </View>

      {/* Tab Bar */}
      <View className="flex-row bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        {(["topics", "questions", "timers", "levels"] as TabType[]).map((tab) => (
          <TouchableOpacity
            key={tab}
            onPress={() => setActiveTab(tab)}
            className={`flex-1 py-4 ${activeTab === tab ? "border-b-2 border-orange-500" : ""}`}
          >
            <Text
              className={`text-center font-semibold capitalize ${activeTab === tab ? "text-orange-500" : "text-gray-600 dark:text-gray-300"
                }`}
            >
              {tab}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* ── Content ─────────────────────────────────────────────────────────── */}
      <ScrollView className="flex-1 p-4">

        {/* ── Topics Tab ────────────────────────────────────────────────────── */}
        {activeTab === "topics" && (
          <View>
            <View className="flex-row justify-between items-center mb-4">
              <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 dark:text-gray-100">
                Practice Topics ({topics.length})
              </Text>
              <TouchableOpacity
                onPress={handleAddTopic}
                className="bg-orange-500 rounded-lg px-4 py-2"
              >
                <Text className="text-white font-semibold">+ Add Topic</Text>
              </TouchableOpacity>
            </View>

            {topics.length === 0 ? (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-8 items-center">
                <Text className="text-gray-500 dark:text-gray-400 dark:text-gray-400">No topics yet</Text>
              </View>
            ) : (
              topics.map((topic) => {
                const badge = getLockBadge(topic.lockType);
                return (
                  <View key={topic.id} className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-3 border border-gray-200 dark:border-dark-border">
                    <View className="flex-row items-center mb-2">
                      <Text className="text-3xl mr-3 text-gray-900 dark:text-gray-50">{topic.symbol}</Text>
                      <View className="flex-1">
                        <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 dark:text-gray-100">{topic.name}</Text>
                        <Text className="text-sm text-gray-500 dark:text-gray-400 dark:text-gray-400">Order: {topic.order}</Text>
                      </View>
                      <View className="items-end gap-1">
                        <View className={`px-3 py-1 rounded-full ${badge.bg}`}>
                          <Text className={`text-xs font-semibold ${badge.text}`}>
                            {badge.label}
                          </Text>
                        </View>
                        <Text className={`text-xs ${topic.enabled ? "text-green-600" : "text-red-600"}`}>
                          {topic.enabled ? "Enabled" : "Disabled"}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row gap-2 mt-3">
                      <TouchableOpacity
                        onPress={() => handleEditTopic(topic)}
                        className="flex-1 bg-blue-500 rounded-lg py-2"
                      >
                        <Text className="text-white text-center font-semibold">Edit</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteTopic(topic.id)}
                        className="flex-1 bg-red-500 rounded-lg py-2"
                      >
                        <Text className="text-white text-center font-semibold">Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        )}

        {/* ── Questions Tab ─────────────────────────────────────────────────── */}
        {activeTab === "questions" && (
          <View>
            <View className="mb-4">
              <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">Select Topic:</Text>
              <View className="bg-white dark:bg-dark-surface rounded-lg border border-gray-300 dark:border-dark-border">
                <Picker
                  selectedValue={selectedTopic}
                  onValueChange={(value) => setSelectedTopic(value)}
                  style={{ height: 50, color: isDark ? "#F9FAFB" : "#000000" }}
                  dropdownIconColor={isDark ? "#9CA3AF" : "#6B7280"}
                >
                  <Picker.Item label="-- Select a Topic --" value={null} style={{ color: isDark ? "#9CA3AF" : "#6B7280" }} />
                  {topics.map((topic) => (
                    <Picker.Item
                      key={topic.id}
                      label={`${topic.symbol} ${topic.name}`}
                      value={topic.id}
                      style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                    />
                  ))}
                </Picker>
              </View>
            </View>

            {selectedTopic && (
              <View className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                <Text className="text-sm font-bold text-blue-900 mb-2">
                  📊 Excel Upload Format:
                </Text>
                <Text className="text-xs text-blue-800 mb-1">• Column A: Question (Required)</Text>
                <Text className="text-xs text-blue-800 mb-1">• Column B: Answer (Required)</Text>
                <Text className="text-xs text-blue-800">• Column C: Level (Required — e.g. 1, 2, 3)</Text>
              </View>
            )}

            {selectedTopic && (
              <View className="flex-row gap-2 mb-4">
                <TouchableOpacity
                  onPress={handleAddQuestion}
                  className="flex-1 bg-orange-500 rounded-lg py-3"
                >
                  <Text className="text-white text-center font-semibold">+ Add Question</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleExcelUpload}
                  disabled={uploadLoading}
                  className={`flex-1 rounded-lg py-3 ${uploadLoading ? "bg-gray-400" : "bg-green-500"}`}
                >
                  {uploadLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text className="text-white text-center font-semibold">📊 Upload Excel</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {selectedTopic ? (
              questions.length === 0 ? (
                <View className="bg-white dark:bg-dark-surface rounded-xl p-8 items-center">
                  <Text className="text-gray-500 dark:text-gray-400 dark:text-gray-400">No questions yet for this topic</Text>
                </View>
              ) : (
                questions.map((q, index) => (
                  <View key={q.id} className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-3 border border-gray-200 dark:border-dark-border">
                    <View className="flex-row justify-between items-start mb-2">
                      <View className="flex-1">
                        <Text className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-1">
                          Q{index + 1}: {q.question}
                        </Text>
                        <Text className="text-sm text-green-600">Answer: {q.answer}</Text>
                      </View>
                      <View className="bg-light-orange px-3 py-1 rounded-full ml-2">
                        <Text className="text-xs font-bold text-orange-700">Level {q.level}</Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleDeleteQuestion(q)}
                      className="bg-red-500 rounded-lg py-2 mt-2"
                    >
                      <Text className="text-white text-center font-semibold">Delete</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )
            ) : (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-8 items-center">
                <Text className="text-gray-500 dark:text-gray-400 dark:text-gray-400">Please select a topic first</Text>
              </View>
            )}
          </View>
        )}

        {/* ── Timers Tab ────────────────────────────────────────────────────── */}
        {activeTab === "timers" && (
          <View>
            <View className="flex-row justify-between items-center mb-4">
              <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 dark:text-gray-100">
                Timer Durations ({timerDurations.length})
              </Text>
              <TouchableOpacity
                onPress={handleAddTimer}
                className="bg-orange-500 rounded-lg px-4 py-2"
              >
                <Text className="text-white font-semibold">+ Add Timer</Text>
              </TouchableOpacity>
            </View>

            {timerDurations.length === 0 ? (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-8 items-center">
                <Text className="text-gray-500 dark:text-gray-400 dark:text-gray-400">No timers yet</Text>
              </View>
            ) : (
              timerDurations.map((timer) => {
                const badge = getLockBadge(timer.lockType);
                return (
                  <View key={timer.id} className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-3 border border-gray-200 dark:border-dark-border">
                    <View className="flex-row items-center mb-2">
                      <Text className="text-3xl mr-3">{timer.icon || "⏱️"}</Text>
                      <View className="flex-1">
                        <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 dark:text-gray-100">{timer.label}</Text>
                        <Text className="text-sm text-gray-500 dark:text-gray-400 dark:text-gray-400">
                          Duration: {timer.value} minutes
                        </Text>
                      </View>
                      <View className="items-end gap-1">
                        <View className={`px-3 py-1 rounded-full ${badge.bg}`}>
                          <Text className={`text-xs font-semibold ${badge.text}`}>
                            {badge.label}
                          </Text>
                        </View>
                        <Text className={`text-xs ${timer.enabled ? "text-green-600" : "text-red-600"}`}>
                          {timer.enabled ? "Enabled" : "Disabled"}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row gap-2 mt-3">
                      <TouchableOpacity
                        onPress={() => handleEditTimer(timer)}
                        className="flex-1 bg-blue-500 rounded-lg py-2"
                      >
                        <Text className="text-white text-center font-semibold">Edit</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteTimer(timer.id)}
                        className="flex-1 bg-red-500 rounded-lg py-2"
                      >
                        <Text className="text-white text-center font-semibold">Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        )}

        {/* ── Levels Tab ────────────────────────────────────────────────────── */}
        {activeTab === "levels" && (
          <View>
            <View className="flex-row justify-between items-center mb-4">
              <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 dark:text-gray-100">
                Level Settings ({levelSettings.length})
              </Text>
              <TouchableOpacity
                onPress={handleAddLevelSettings}
                className="bg-orange-500 rounded-lg px-4 py-2"
              >
                <Text className="text-white font-semibold">+ Add Level</Text>
              </TouchableOpacity>
            </View>

            {levelSettings.length === 0 ? (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-8 items-center">
                <Text className="text-gray-500 dark:text-gray-400 dark:text-gray-400">No level settings yet</Text>
              </View>
            ) : (
              levelSettings.map((level) => (
                <View key={level.level} className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-3 border border-gray-200 dark:border-dark-border">
                  <View className="flex-row items-center mb-2">
                    <View className="flex-1">
                      <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 dark:text-gray-100">Level {level.level}</Text>
                      <Text className="text-sm text-gray-500 dark:text-gray-400 dark:text-gray-400">
                        Questions per level: {level.questionsPerLevel}
                      </Text>
                    </View>
                    <Text className={`text-xs font-semibold ${level.enabled ? "text-green-600" : "text-red-600"}`}>
                      {level.enabled ? "Enabled" : "Disabled"}
                    </Text>
                  </View>

                  <View className="flex-row gap-2 mt-3">
                    <TouchableOpacity
                      onPress={() => handleEditLevelSettings(level)}
                      className="flex-1 bg-blue-500 rounded-lg py-2"
                    >
                      <Text className="text-white text-center font-semibold">Edit</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeleteLevelSettings(level.level)}
                      className="flex-1 bg-red-500 rounded-lg py-2"
                    >
                      <Text className="text-white text-center font-semibold">Delete</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        )}

      </ScrollView>

      {/* ══ Topic Modal ═══════════════════════════════════════════════════════ */}
      <Modal
        visible={showTopicModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowTopicModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <ScrollView style={{ width: "100%" }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
            <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 w-full">
              <Text className="text-2xl font-bold text-gray-800 dark:text-gray-100 mb-4">
                {editingTopic ? "Edit Topic" : "Add Topic"}
              </Text>

              <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Topic Name</Text>
              <TextInput
                placeholderTextColor="#6B7280"
                value={topicName}
                onChangeText={setTopicName}
                placeholder="e.g., Addition"
                className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              />

              <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Symbol / Icon</Text>
              <TextInput
                placeholderTextColor="#6B7280"
                value={topicSymbol}
                onChangeText={setTopicSymbol}
                placeholder="e.g., +"
                className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              />

              <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Order</Text>
              <TextInput
                placeholderTextColor="#6B7280"
                value={topicOrder}
                onChangeText={setTopicOrder}
                placeholder="e.g., 1"
                keyboardType="numeric"
                className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              />

              <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Lock Type</Text>
              <View className="bg-gray-100 dark:bg-gray-700 rounded-lg mb-3">
                <Picker
                  selectedValue={topicLockType}
                  onValueChange={(value) =>
                    setTopicLockType(value as "free" | "ad" | "subscription")
                  }
                  style={{ height: 50, color: isDark ? "#F9FAFB" : "#000000" }}
                >
                  <Picker.Item label="✅ Free" value="free" style={{ color: isDark ? "#F9FAFB" : "#000000" }} />
                  <Picker.Item label="📺 Watch Ad" value="ad" style={{ color: isDark ? "#F9FAFB" : "#000000" }} />
                  <Picker.Item label="👑 Subscription" value="subscription" style={{ color: isDark ? "#F9FAFB" : "#000000" }} />
                </Picker>
              </View>

              <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Lock Icon (emoji)</Text>
              <TextInput
                placeholderTextColor="#6B7280"
                value={topicLockIcon}
                onChangeText={setTopicLockIcon}
                placeholder="e.g., 🔒"
                className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              />

              <View className="flex-row items-center justify-between mb-5">
                <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200">Enabled</Text>
                <Switch
                  value={topicEnabled}
                  onValueChange={setTopicEnabled}
                  trackColor={{ false: "#D1D5DB", true: "#F97316" }}
                />
              </View>

              <View className="flex-row gap-3">
                <TouchableOpacity
                  onPress={() => setShowTopicModal(false)}
                  className="flex-1 bg-gray-200 rounded-lg py-3"
                >
                  <Text className="text-gray-700 font-semibold text-center">Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleSaveTopic}
                  className="flex-1 bg-orange-500 rounded-lg py-3"
                >
                  <Text className="text-white font-semibold text-center">Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* ══ Timer Modal ═══════════════════════════════════════════════════════ */}
      <Modal
        visible={showTimerModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowTimerModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 w-full">
            <Text className="text-2xl font-bold text-gray-800 dark:text-gray-100 mb-4">
              {editingTimer ? "Edit Timer" : "Add Timer"}
            </Text>

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Duration (minutes)</Text>
            <TextInput
              value={timerValue}
              onChangeText={setTimerValue}
              placeholder="e.g., 10"
              placeholderTextColor="#6B7280"
              keyboardType="numeric"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Label</Text>
            <TextInput
              value={timerLabel}
              onChangeText={setTimerLabel}
              placeholder="e.g., 10 Min"
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Lock Type</Text>
            <View className="bg-gray-100 dark:bg-gray-700 rounded-lg mb-3">
              <Picker
                selectedValue={timerLockType}
                onValueChange={(value) =>
                  setTimerLockType(value as "free" | "ad" | "premium")
                }
                style={{ height: 50, color: isDark ? "#F9FAFB" : "#000000" }}
              >
                <Picker.Item label="✅ Free" value="free" style={{ color: isDark ? "#F9FAFB" : "#000000" }} />
                <Picker.Item label="📺 Watch Ad" value="ad" style={{ color: isDark ? "#F9FAFB" : "#000000" }} />
                <Picker.Item label="👑 Premium" value="premium" style={{ color: isDark ? "#F9FAFB" : "#000000" }} />
              </Picker>
            </View>

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Icon (emoji)</Text>
            <TextInput
              value={timerIcon}
              onChangeText={setTimerIcon}
              placeholder="e.g., ⏱️"
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <View className="flex-row items-center justify-between mb-5">
              <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200">Enabled</Text>
              <Switch
                value={timerEnabled}
                onValueChange={setTimerEnabled}
                trackColor={{ false: "#D1D5DB", true: "#F97316" }}
              />
            </View>

            <View className="flex-row gap-3">
              <TouchableOpacity
                onPress={() => setShowTimerModal(false)}
                className="flex-1 bg-gray-200 rounded-lg py-3"
              >
                <Text className="text-gray-700 font-semibold text-center">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveTimer}
                className="flex-1 bg-orange-500 rounded-lg py-3"
              >
                <Text className="text-white font-semibold text-center">Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ══ Level Settings Modal ══════════════════════════════════════════════ */}
      <Modal
        visible={showLevelSettingsModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowLevelSettingsModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 w-full">
            <Text className="text-2xl font-bold text-gray-800 dark:text-gray-100 mb-4">
              {editingLevel ? "Edit Level" : "Add Level"}
            </Text>

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Level Number</Text>
            <TextInput
              value={levelNumber}
              onChangeText={setLevelNumber}
              placeholder="e.g., 1"
              placeholderTextColor="#6B7280"
              keyboardType="numeric"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Questions Per Level</Text>
            <TextInput
              value={levelQuestionsCount}
              onChangeText={setLevelQuestionsCount}
              placeholder="e.g., 10"
              placeholderTextColor="#6B7280"
              keyboardType="numeric"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <View className="flex-row items-center justify-between mb-5">
              <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200">Enabled</Text>
              <Switch
                value={levelEnabled}
                onValueChange={setLevelEnabled}
                trackColor={{ false: "#D1D5DB", true: "#F97316" }}
              />
            </View>

            <View className="flex-row gap-3">
              <TouchableOpacity
                onPress={() => setShowLevelSettingsModal(false)}
                className="flex-1 bg-gray-200 rounded-lg py-3"
              >
                <Text className="text-gray-700 font-semibold text-center">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveLevelSettings}
                className="flex-1 bg-orange-500 rounded-lg py-3"
              >
                <Text className="text-white font-semibold text-center">Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ══ Question Modal ════════════════════════════════════════════════════ */}
      <Modal
        visible={showQuestionModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowQuestionModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 w-full">
            <Text className="text-2xl font-bold text-gray-800 dark:text-gray-100 mb-4">Add Question</Text>

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Question</Text>
            <TextInput
              value={questionText}
              onChangeText={setQuestionText}
              placeholder="e.g., 5 + 3"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Answer</Text>
            <TextInput
              value={questionAnswer}
              onChangeText={setQuestionAnswer}
              placeholder="e.g., 8"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Level</Text>
            <TextInput
              value={questionLevel}
              onChangeText={setQuestionLevel}
              placeholder="e.g., 1"
              keyboardType="numeric"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <View className="flex-row gap-3">
              <TouchableOpacity
                onPress={() => setShowQuestionModal(false)}
                className="flex-1 bg-gray-200 rounded-lg py-3"
              >
                <Text className="text-gray-700 font-semibold text-center">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveQuestion}
                className="flex-1 bg-orange-500 rounded-lg py-3"
              >
                <Text className="text-white font-semibold text-center">Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

    </View>
  );
}
