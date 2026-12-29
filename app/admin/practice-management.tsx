import { Ionicons } from "@expo/vector-icons";
import { Picker } from "@react-native-picker/picker";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { get, push, ref, remove, update } from "firebase/database";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
import { getPickerItemStyle, useTheme } from "../../contexts/ThemeContext";
import { contentApi } from "../../utils/contentApi";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  Difficulty,
  getDifficultyLabel,
  getMaxQuestions,
  MAX_QUESTIONS_LIMIT,
  MAX_QUESTIONS_OPTIONS,
  MaxQuestions,
  parseMaxQuestions,
} from "../../utils/practiceDifficulty";
import { ParsedPracticeSheet, parsePracticeRows, practiceQuestionKey } from "../../utils/practiceExcel";
import { clearCachedQuestions } from "../../utils/practiceQuestions";
import { removeCachedTopic, updateCachedMaxQuestions } from "../../utils/practiceTopicCache";

// ─── Types ────────────────────────────────────────────────────────────────────

type TabType = "topics" | "questions" | "timers";

interface Topic {
  id: string;
  name: string;
  symbol: string;
  order: number;
  enabled: boolean;
  lockType: "free" | "ad" | "subscription";
  lockIcon: string;
  maxQuestions?: MaxQuestions;
}

interface TimerDuration {
  id: string;
  value: number;
  label: string;
  lockType: "free" | "ad" | "premium";
  icon: string;
  enabled: boolean;
}

interface PracticeQuestion {
  id?: string;
  question: string;
  answer: string;
  difficulty: Difficulty;
}

// ─── Config ───────────────────────────────────────────────────────────────────

const DIFFICULTY_NAMES = DIFFICULTIES.map((d) => d.label).join(", ");
const PICKER_BOX_CLASS =
  "bg-white dark:bg-dark-surface rounded-lg border border-gray-300 dark:border-dark-border overflow-hidden";

// ─── Component ────────────────────────────────────────────────────────────────

export default function PracticeManagement() {
  const { isDark } = useTheme();
  const pickerItemStyle = getPickerItemStyle(isDark);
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
  const [questionDifficulty, setQuestionDifficulty] = useState<Difficulty>(DEFAULT_DIFFICULTY);
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty>(DEFAULT_DIFFICULTY);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [viewingDifficulty, setViewingDifficulty] = useState<Difficulty | null>(null);
  const [editingMaxFor, setEditingMaxFor] = useState<Difficulty | null>(null);
  const [maxInput, setMaxInput] = useState("");
  const [savingMax, setSavingMax] = useState(false);
  const selectedTopicRef = useRef<string | null>(null);

  // ── Timer Duration States ───────────────────────────────────────────────────
  const [timerDurations, setTimerDurations] = useState<TimerDuration[]>([]);
  const [showTimerModal, setShowTimerModal] = useState(false);
  const [editingTimer, setEditingTimer] = useState<TimerDuration | null>(null);
  const [timerValue, setTimerValue] = useState("");
  const [timerLabel, setTimerLabel] = useState("");
  const [timerLockType, setTimerLockType] = useState<"free" | "ad" | "premium">("free");
  const [timerIcon, setTimerIcon] = useState("");
  const [timerEnabled, setTimerEnabled] = useState(true);

  // ─── Init ───────────────────────────────────────────────────────────────────

  useEffect(() => {
    loadTopics();
    loadTimerDurations();
  }, []);

  useEffect(() => {
    selectedTopicRef.current = selectedTopic;
    setQuestions([]);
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
            maxQuestions: t.maxQuestions,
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

  // Reads only the difficulty nodes, so the old level data is never downloaded.
  const loadQuestions = async (topicId: string) => {
    if (selectedTopicRef.current !== topicId) return;
    try {
      setQuestionsLoading(true);
      const snaps = await Promise.all(
        DIFFICULTIES.map((d) => get(ref(database, `practiceQuestions/${topicId}/${d.key}`)))
      );
      const questionsList: PracticeQuestion[] = [];
      snaps.forEach((snap, i) => {
        if (!snap.exists()) return;
        const difficulty = DIFFICULTIES[i].key;
        Object.entries(snap.val() || {}).forEach(([qId, q]: [string, any]) => {
          questionsList.push({ id: qId, difficulty, question: q?.question ?? "", answer: String(q?.answer ?? "") });
        });
      });
      // Skips a late answer for a topic the admin has already left.
      if (selectedTopicRef.current === topicId) setQuestions(questionsList);
    } catch (error) {
      console.error("Error loading questions:", error);
      Alert.alert("Error", "Failed to load questions. Please select the topic again.");
    } finally {
      if (selectedTopicRef.current === topicId) setQuestionsLoading(false);
    }
  };

  // Clears the server cache so players get the change right away.
  const invalidatePracticeCache = async (topicId: string) => {
    await clearCachedQuestions(topicId);
    const cleared = await contentApi.invalidate("practiceQuestions", topicId);
    if (!cleared) console.warn("Practice cache was not cleared, players may see old questions for a while.");
  };

  const invalidateTopicCache = async () => {
    const cleared = await contentApi.invalidate("practiceTopics");
    if (!cleared) console.warn("Topic cache was not cleared, players may see the old topics for a while.");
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
      const jsonData = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);

      if (!jsonData || jsonData.length === 0) {
        Alert.alert("Error", "Excel file is empty or invalid");
        return;
      }

      const sheet = parsePracticeRows(
        jsonData,
        selectedDifficulty,
        questions.map((q) => practiceQuestionKey(q.difficulty, q.question)),
      );

      if (sheet.rows.length === 0) {
        if (sheet.duplicateCount > 0) {
          Alert.alert("Nothing to Add", "These questions are already added.");
        } else {
          Alert.alert(
            "Error",
            `No valid questions found. The first row of the Excel must have the headings Question and Answer. Difficulty is optional, but must be one of: ${DIFFICULTY_NAMES}.`,
          );
        }
        return;
      }

      if (sheet.noDifficultyCount === 0) {
        await saveUploadedQuestions(selectedTopic, sheet);
        return;
      }

      // Ask first, because the selected button decides where these questions go.
      const label = getDifficultyLabel(selectedDifficulty);
      Alert.alert(
        `Add to ${label}?`,
        `File: ${result.assets[0].name}\n\n${sheet.noDifficultyCount} questions have no Difficulty in the Excel. They will be added to ${topicLabel} → ${label}.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: `Add to ${label}`, onPress: () => saveUploadedQuestions(selectedTopic, sheet) },
        ],
      );
    } catch (error) {
      console.error("Error reading Excel:", error);
      Alert.alert("Error", "Failed to read the Excel file. Please try again.");
    } finally {
      setUploadLoading(false);
    }
  };

  const saveUploadedQuestions = async (topicId: string, sheet: ParsedPracticeSheet) => {
    try {
      setUploadLoading(true);

      // One multi-path update adds the new questions without replacing the old ones.
      const updates: { [path: string]: { question: string; answer: string } } = {};
      sheet.rows.forEach(({ difficulty, question, answer }) => {
        const questionId = push(ref(database, `practiceQuestions/${topicId}/${difficulty}`)).key;
        updates[`${difficulty}/${questionId}`] = { question, answer };
      });

      await update(ref(database, `practiceQuestions/${topicId}`), updates);
      await invalidatePracticeCache(topicId);

      const notes = [`${sheet.rows.length} questions uploaded!`];
      if (sheet.duplicateCount > 0) notes.push(`${sheet.duplicateCount} repeated questions were skipped.`);
      if (sheet.errorCount > 0) notes.push(`${sheet.errorCount} rows had errors and were skipped.`);
      Alert.alert("Upload Successful", notes.join("\n"));
      loadQuestions(topicId);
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
              await Promise.all([invalidateTopicCache(), invalidatePracticeCache(topicId), removeCachedTopic(topicId)]);
              setTopics((prev) => prev.filter((t) => t.id !== topicId));
              // Otherwise the Questions tab could still save into the deleted topic.
              if (selectedTopicRef.current === topicId) setSelectedTopic(null);
              Alert.alert("Success", "Topic deleted successfully");
            } catch (error) {
              console.error("Error deleting topic:", error);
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
              console.error("Error deleting timer:", error);
              Alert.alert("Error", "Failed to delete timer");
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
    setQuestionDifficulty(selectedDifficulty);
    setShowQuestionModal(true);
  };

  const handleSaveQuestion = async () => {
    if (!questionText.trim() || !questionAnswer.trim()) {
      Alert.alert("Error", "Please fill in all fields");
      return;
    }
    try {
      const questionRef = push(ref(database, `practiceQuestions/${selectedTopic}/${questionDifficulty}`));
      await update(questionRef, { question: questionText.trim(), answer: questionAnswer.trim() });
      Alert.alert("Success", `Question added to ${getDifficultyLabel(questionDifficulty)}`);

      await invalidatePracticeCache(selectedTopic!);
      setSelectedDifficulty(questionDifficulty);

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
              await remove(
                ref(database, `practiceQuestions/${selectedTopic}/${question.difficulty}/${question.id}`)
              );
              await invalidatePracticeCache(selectedTopic!);
              setQuestions((prev) => prev.filter((q) => q.id !== question.id));
              Alert.alert("Success", "Question deleted successfully");
            } catch (error) {
              console.error("Error deleting question:", error);
              Alert.alert("Error", "Failed to delete question");
            }
          },
        },
      ]
    );
  };

  const handleDeleteAll = (difficulty: Difficulty) => {
    if (!selectedTopic) return;
    const topicId = selectedTopic;
    const label = getDifficultyLabel(difficulty);
    const count = questionsOf(difficulty).length;

    Alert.alert(
      `Delete all ${label} questions?`,
      `All ${count} questions in ${topicLabel} → ${label} will be deleted. This can't be undone. Players will then see "No Questions Available".`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: `Delete ${count}`,
          style: "destructive",
          onPress: async () => {
            try {
              await remove(ref(database, `practiceQuestions/${topicId}/${difficulty}`));
              await invalidatePracticeCache(topicId);
              if (selectedTopicRef.current === topicId) {
                setQuestions((prev) => prev.filter((q) => q.difficulty !== difficulty));
              }
              Alert.alert("Success", `${count} ${label} questions deleted`);
            } catch (error) {
              console.error("Error deleting questions:", error);
              Alert.alert("Error", "Failed to delete the questions");
            }
          },
        },
      ],
    );
  };

  // ─── Max Display ─────────────────────────────────────────────────────────────

  const openEditMax = (difficulty: Difficulty) => {
    setMaxInput(getMaxQuestions(currentTopic?.maxQuestions, difficulty).toString());
    setEditingMaxFor(difficulty);
  };

  const handleSaveMax = async () => {
    if (!selectedTopic || !editingMaxFor) return;
    const max = parseMaxQuestions(maxInput);
    if (max === null) {
      Alert.alert("Error", `Please enter a whole number from 1 to ${MAX_QUESTIONS_LIMIT}`);
      return;
    }
    try {
      setSavingMax(true);
      await update(ref(database, `practiceTopics/${selectedTopic}/maxQuestions`), { [editingMaxFor]: max });
      await updateCachedMaxQuestions(selectedTopic, editingMaxFor, max);
      setTopics((prev) =>
        prev.map((t) =>
          t.id === selectedTopic ? { ...t, maxQuestions: { ...t.maxQuestions, [editingMaxFor]: max } } : t,
        ),
      );
      setEditingMaxFor(null);

      await invalidateTopicCache();
      Alert.alert("Success", `${getDifficultyLabel(editingMaxFor)} now shows ${max} questions per round`);
    } catch (error) {
      console.error("Error saving max display:", error);
      Alert.alert("Error", "Failed to save the number of questions");
    } finally {
      setSavingMax(false);
    }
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

  const currentTopic = topics.find((t) => t.id === selectedTopic);
  const topicLabel = currentTopic?.name.trim() || "this topic";
  const questionsOf = (difficulty: Difficulty) => questions.filter((q) => q.difficulty === difficulty);
  const selectedCount = questionsOf(selectedDifficulty).length;
  const isEmpty = selectedCount === 0;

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
        <Text className="text-blue-100 mt-1">Manage topics, questions & timers</Text>
      </View>

      {/* Tab Bar */}
      <View className="flex-row bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        {(["topics", "questions", "timers"] as TabType[]).map((tab) => (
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
              <View className={PICKER_BOX_CLASS}>
                <Picker
                  mode="dropdown"
                  selectedValue={selectedTopic}
                  onValueChange={(value) => setSelectedTopic(value)}
                  style={{ height: 50, color: isDark ? "#F9FAFB" : "#000000" }}
                  dropdownIconColor={isDark ? "#9CA3AF" : "#6B7280"}
                >
                  <Picker.Item label="-- Select a Topic --" value={null} style={{ ...pickerItemStyle, color: isDark ? "#9CA3AF" : "#6B7280" }} />
                  {topics.map((topic) => (
                    <Picker.Item
                      key={topic.id}
                      label={`${topic.symbol} ${topic.name}`}
                      value={topic.id}
                      style={pickerItemStyle}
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
                <Text className="text-xs text-blue-800">• Column C: Difficulty (Optional — {DIFFICULTY_NAMES}). If empty, questions go to the button selected below: {getDifficultyLabel(selectedDifficulty)}</Text>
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

            {selectedTopic && !questionsLoading && (
              <View className="flex-row mb-4" style={{ gap: 8 }}>
                {DIFFICULTIES.map((d) => {
                  const active = selectedDifficulty === d.key;
                  return (
                    <TouchableOpacity
                      key={d.key}
                      onPress={() => setSelectedDifficulty(d.key)}
                      className={`flex-1 rounded-lg py-2 border ${active ? "bg-orange-500 border-orange-500" : "bg-white dark:bg-dark-surface border-gray-300 dark:border-dark-border"}`}
                    >
                      <Text className={`text-center font-semibold ${active ? "text-white" : "text-gray-700 dark:text-gray-200"}`}>
                        {d.label} ({questionsOf(d.key).length})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {!selectedTopic ? (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-8 items-center">
                <Text className="text-gray-500 dark:text-gray-400">Please select a topic first</Text>
              </View>
            ) : questionsLoading ? (
              <ActivityIndicator size="large" color="#F97316" style={{ marginVertical: 32 }} />
            ) : (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4 border border-gray-200 dark:border-dark-border">
                <Text className="text-base font-medium text-gray-800 dark:text-gray-100 mb-3">
                  {topicLabel} • {getDifficultyLabel(selectedDifficulty)}
                </Text>

                <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded mb-2">
                  <Text className="text-gray-500 dark:text-gray-400 text-xs">Questions</Text>
                  <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">
                    {isEmpty ? "0 (players see No Questions Available)" : selectedCount}
                  </Text>
                </View>
                <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded mb-3">
                  <Text className="text-gray-500 dark:text-gray-400 text-xs">Max Display</Text>
                  <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">
                    {getMaxQuestions(currentTopic?.maxQuestions, selectedDifficulty)}
                  </Text>
                </View>

                <View className="flex-row" style={{ gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => setViewingDifficulty(selectedDifficulty)}
                    disabled={isEmpty}
                    className="bg-primary rounded-lg flex-1 flex-row items-center justify-center"
                    style={{ height: 42, gap: 6, opacity: isEmpty ? 0.4 : 1 }}
                  >
                    <Ionicons name="eye-outline" size={16} color="#fff" />
                    <Text className="text-white text-sm font-semibold" numberOfLines={1}>View</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => openEditMax(selectedDifficulty)}
                    className="bg-gray-500 dark:bg-gray-600 rounded-lg flex-1 flex-row items-center justify-center"
                    style={{ height: 42, gap: 6 }}
                  >
                    <Ionicons name="create-outline" size={16} color="#fff" />
                    <Text className="text-white text-sm font-semibold" numberOfLines={1}>Edit Max</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleDeleteAll(selectedDifficulty)}
                    disabled={isEmpty}
                    className="bg-red-500 rounded-lg flex-1 flex-row items-center justify-center"
                    style={{ height: 42, gap: 6, opacity: isEmpty ? 0.4 : 1 }}
                  >
                    <Ionicons name="trash-outline" size={16} color="#fff" />
                    <Text className="text-white text-sm font-semibold" numberOfLines={1}>Delete</Text>
                  </TouchableOpacity>
                </View>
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
              <View className={`${PICKER_BOX_CLASS} mb-3`}>
                <Picker
                  mode="dropdown"
                  selectedValue={topicLockType}
                  onValueChange={(value) =>
                    setTopicLockType(value as "free" | "ad" | "subscription")
                  }
                  style={{ height: 50, color: isDark ? "#F9FAFB" : "#000000" }}
                >
                  <Picker.Item label="✅ Free" value="free" style={pickerItemStyle} />
                  <Picker.Item label="📺 Watch Ad" value="ad" style={pickerItemStyle} />
                  <Picker.Item label="👑 Subscription" value="subscription" style={pickerItemStyle} />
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
            <View className={`${PICKER_BOX_CLASS} mb-3`}>
              <Picker
                mode="dropdown"
                selectedValue={timerLockType}
                onValueChange={(value) =>
                  setTimerLockType(value as "free" | "ad" | "premium")
                }
                style={{ height: 50, color: isDark ? "#F9FAFB" : "#000000" }}
              >
                <Picker.Item label="✅ Free" value="free" style={pickerItemStyle} />
                <Picker.Item label="📺 Watch Ad" value="ad" style={pickerItemStyle} />
                <Picker.Item label="👑 Premium" value="premium" style={pickerItemStyle} />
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

            <Text className="text-sm font-semibold text-gray-600 dark:text-gray-300 mb-1">Difficulty</Text>
            <View className="flex-row mb-4" style={{ gap: 8 }}>
              {DIFFICULTIES.map((d) => {
                const active = questionDifficulty === d.key;
                return (
                  <TouchableOpacity
                    key={d.key}
                    onPress={() => setQuestionDifficulty(d.key)}
                    className={`flex-1 rounded-lg py-3 border ${active ? "bg-orange-500 border-orange-500" : "bg-gray-100 dark:bg-gray-700 border-gray-200 dark:border-dark-border"}`}
                  >
                    <Text className={`text-center font-semibold ${active ? "text-white" : "text-gray-700 dark:text-gray-200"}`}>
                      {d.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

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

      {/* ══ View Questions Modal ══════════════════════════════════════════════ */}
      <Modal
        visible={viewingDifficulty !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setViewingDifficulty(null)}
      >
        <View className="flex-1 bg-black/50 justify-center p-5">
          {viewingDifficulty && (
            <View className="bg-white dark:bg-dark-surface rounded-xl p-5 max-h-[80%]">
              <View className="flex-row justify-between items-center mb-4">
                <Text className="flex-1 text-lg font-bold text-gray-900 dark:text-gray-50">
                  {topicLabel} • {getDifficultyLabel(viewingDifficulty)} ({questionsOf(viewingDifficulty).length})
                </Text>
                <TouchableOpacity onPress={() => setViewingDifficulty(null)} hitSlop={12}>
                  <Ionicons name="close" size={24} color={isDark ? "#9CA3AF" : "#6B7280"} />
                </TouchableOpacity>
              </View>

              <FlatList
                data={questionsOf(viewingDifficulty)}
                keyExtractor={(q, i) => q.id ?? i.toString()}
                initialNumToRender={20}
                windowSize={5}
                ListEmptyComponent={
                  <Text className="text-gray-500 dark:text-gray-400 text-center py-6">No questions left.</Text>
                }
                renderItem={({ item, index }) => (
                  <View className="flex-row items-center py-3 border-b border-gray-100 dark:border-dark-border">
                    <View className="flex-1">
                      <Text className="font-medium text-gray-900 dark:text-gray-50">{index + 1}. {item.question}</Text>
                      <Text className="text-sm text-green-600 dark:text-green-400">Answer: {item.answer}</Text>
                    </View>
                    <TouchableOpacity onPress={() => handleDeleteQuestion(item)} hitSlop={8} className="p-2 ml-2">
                      <Ionicons name="trash-outline" size={20} color="#EF4444" />
                    </TouchableOpacity>
                  </View>
                )}
              />
            </View>
          )}
        </View>
      </Modal>

      {/* ══ Edit Max Modal ════════════════════════════════════════════════════ */}
      <Modal
        visible={editingMaxFor !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingMaxFor(null)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center p-5">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-5 w-full">
            <Text className="text-lg font-bold mb-2 text-center text-gray-900 dark:text-gray-50">
              {editingMaxFor ? `${topicLabel} • ${getDifficultyLabel(editingMaxFor)}` : ""}
            </Text>
            <Text className="text-sm text-gray-600 dark:text-gray-300 mb-3">
              How many questions to show in one round. A new round starts until the time ends.
            </Text>

            <View className="flex-row mb-3" style={{ gap: 8 }}>
              {MAX_QUESTIONS_OPTIONS.map((option) => {
                const active = maxInput === option.toString();
                return (
                  <TouchableOpacity
                    key={option}
                    onPress={() => setMaxInput(option.toString())}
                    className={`flex-1 rounded-lg py-3 border ${active ? "bg-orange-500 border-orange-500" : "bg-gray-100 dark:bg-gray-700 border-gray-200 dark:border-dark-border"}`}
                  >
                    <Text className={`text-center font-semibold ${active ? "text-white" : "text-gray-700 dark:text-gray-200"}`}>
                      {option}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              value={maxInput}
              onChangeText={setMaxInput}
              keyboardType="numeric"
              placeholder={`Or type a number up to ${MAX_QUESTIONS_LIMIT}`}
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 rounded-lg px-4 py-3 mb-4"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
            />

            <View className="flex-row gap-3">
              <TouchableOpacity onPress={() => setEditingMaxFor(null)} className="flex-1 bg-gray-200 rounded-lg py-3">
                <Text className="text-gray-700 font-semibold text-center">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveMax}
                disabled={savingMax}
                className={`flex-1 rounded-lg py-3 ${savingMax ? "bg-gray-400" : "bg-orange-500"}`}
              >
                <Text className="text-white font-semibold text-center">{savingMax ? "Saving..." : "Save"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

    </View>
  );
}
