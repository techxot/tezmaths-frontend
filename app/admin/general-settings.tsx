import { FontAwesome } from "@expo/vector-icons";
import { get, ref, update } from "firebase/database";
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
import { database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

type TabType = "achievements" | "streaks" | "leaderboard" | "practice";

interface Achievement {
  id: string;
  name: string;
  description: string;
  icon: string;
  type: "streak" | "level" | "points" | "battles";
  requirement: number;
  reward: number;
  enabled: boolean;
}

interface StreakConfig {
  dailyReward: number;
  milestones: {
    days: number;
    reward: number;
    badge: string;
  }[];
}

interface LeaderboardConfig {
  feedbackMessages: string[];
  randomNames: string[];
  updateInterval: number; // in minutes
}

interface PracticeConfig {
  questionsPerLevel: number;
  defaultTimeLimit: number;
  enableLevelLocks: boolean;
}

const DEFAULT_ACHIEVEMENTS: Achievement[] = [
  {
    id: "streak_7",
    name: "Week Warrior",
    description: "Maintain a 7-day streak",
    icon: "🔥",
    type: "streak",
    requirement: 7,
    reward: 100,
    enabled: true,
  },
  {
    id: "streak_30",
    name: "Monthly Master",
    description: "Maintain a 30-day streak",
    icon: "⭐",
    type: "streak",
    requirement: 30,
    reward: 500,
    enabled: true,
  },
  {
    id: "level_10",
    name: "Level 10 Champion",
    description: "Complete Level 10",
    icon: "🏆",
    type: "level",
    requirement: 10,
    reward: 200,
    enabled: true,
  },
  {
    id: "points_10000",
    name: "10K Club",
    description: "Earn 10,000 points",
    icon: "💎",
    type: "points",
    requirement: 10000,
    reward: 1000,
    enabled: true,
  },
];

const DEFAULT_STREAK_CONFIG: StreakConfig = {
  dailyReward: 10,
  milestones: [
    { days: 7, reward: 100, badge: "🔥" },
    { days: 30, reward: 500, badge: "⭐" },
    { days: 100, reward: 2000, badge: "💎" },
    { days: 300, reward: 5000, badge: "👑" },
  ],
};

const DEFAULT_LEADERBOARD_CONFIG: LeaderboardConfig = {
  feedbackMessages: [
    "Great job!",
    "Keep it up!",
    "You're on fire!",
    "Awesome score!",
    "Incredible!",
    "Outstanding!",
    "Phenomenal!",
    "Brilliant!",
    "Excellent work!",
    "You're crushing it!",
  ],
  randomNames: [
    "MathWizard",
    "NumberNinja",
    "CalcKing",
    "AlgebraAce",
    "GeometryGuru",
    "StatsMaster",
    "ProblemSolver",
    "QuizChamp",
    "BrainBox",
    "SmartStudent",
  ],
  updateInterval: 5,
};

const DEFAULT_PRACTICE_CONFIG: PracticeConfig = {
  questionsPerLevel: 10,
  defaultTimeLimit: 30,
  enableLevelLocks: true,
};

export default function GeneralSettings() {
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<TabType>("achievements");
  const [loading, setLoading] = useState(true);

  // Achievements
  const [achievements, setAchievements] = useState<Achievement[]>(
    DEFAULT_ACHIEVEMENTS
  );
  const [showAchievementModal, setShowAchievementModal] = useState(false);
  const [editingAchievement, setEditingAchievement] = useState<Achievement | null>(
    null
  );
  const [achName, setAchName] = useState("");
  const [achDescription, setAchDescription] = useState("");
  const [achIcon, setAchIcon] = useState("");
  const [achType, setAchType] = useState<"streak" | "level" | "points" | "battles">(
    "streak"
  );
  const [achRequirement, setAchRequirement] = useState("");
  const [achReward, setAchReward] = useState("");
  const [achEnabled, setAchEnabled] = useState(true);

  // Streaks
  const [streakConfig, setStreakConfig] = useState<StreakConfig>(
    DEFAULT_STREAK_CONFIG
  );
  const [showMilestoneModal, setShowMilestoneModal] = useState(false);
  const [milestoneDays, setMilestoneDays] = useState("");
  const [milestoneReward, setMilestoneReward] = useState("");
  const [milestoneBadge, setMilestoneBadge] = useState("");

  // Leaderboard
  const [leaderboardConfig, setLeaderboardConfig] = useState<LeaderboardConfig>(
    DEFAULT_LEADERBOARD_CONFIG
  );
  const [newFeedbackMessage, setNewFeedbackMessage] = useState("");
  const [newRandomName, setNewRandomName] = useState("");

  // Practice
  const [practiceConfig, setPracticeConfig] = useState<PracticeConfig>(
    DEFAULT_PRACTICE_CONFIG
  );

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);

      const AsyncStorageModule = await import("@react-native-async-storage/async-storage");
      const Storage = AsyncStorageModule.default;
      const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
      const now = Date.now();

      // Helper to read with cache
      const cachedRead = async (path: string, cacheKey: string) => {
        try {
          const cached = await Storage.getItem(cacheKey);
          const cachedTime = await Storage.getItem(`${cacheKey}_time`);
          if (cached && cachedTime && now - parseInt(cachedTime) < CACHE_TTL) {
            return JSON.parse(cached);
          }
        } catch { /* cache miss */ }

        const snapshot = await get(ref(database, path));
        if (snapshot.exists()) {
          const data = snapshot.val();
          try {
            await Storage.setItem(cacheKey, JSON.stringify(data));
            await Storage.setItem(`${cacheKey}_time`, now.toString());
          } catch { /* non-critical */ }
          return data;
        }
        return null;
      };

      // Load Achievements
      const achData = await cachedRead("achievements", "admin_achievements_cache");
      if (achData) {
        const achList: Achievement[] = Object.entries(achData).map(
          ([id, a]: [string, any]) => ({
            id,
            name: a.name,
            description: a.description,
            icon: a.icon,
            type: a.type,
            requirement: a.requirement,
            reward: a.reward,
            enabled: a.enabled !== false,
          })
        );
        setAchievements(achList);
      }

      // Load Streak Config
      const streakData = await cachedRead("streakConfig", "admin_streakConfig_cache");
      if (streakData) setStreakConfig(streakData);

      // Load Leaderboard Config
      const lbData = await cachedRead("leaderboardConfig", "admin_leaderboardConfig_cache");
      if (lbData) setLeaderboardConfig(lbData);

      // Load Practice Config
      const practiceData = await cachedRead("practiceConfig", "admin_practiceConfig_cache");
      if (practiceData) setPracticeConfig(practiceData);
    } catch (error) {
      console.error("Error loading settings:", error);
    } finally {
      setLoading(false);
    }
  };

  // Achievement Functions
  const handleAddAchievement = () => {
    setEditingAchievement(null);
    setAchName("");
    setAchDescription("");
    setAchIcon("🏆");
    setAchType("streak");
    setAchRequirement("");
    setAchReward("");
    setAchEnabled(true);
    setShowAchievementModal(true);
  };

  const handleEditAchievement = (achievement: Achievement) => {
    setEditingAchievement(achievement);
    setAchName(achievement.name);
    setAchDescription(achievement.description);
    setAchIcon(achievement.icon);
    setAchType(achievement.type);
    setAchRequirement(achievement.requirement.toString());
    setAchReward(achievement.reward.toString());
    setAchEnabled(achievement.enabled);
    setShowAchievementModal(true);
  };

  const handleSaveAchievement = async () => {
    try {
      if (!achName || !achDescription || !achRequirement || !achReward) {
        Alert.alert("Error", "Please fill all fields");
        return;
      }

      const achId = editingAchievement
        ? editingAchievement.id
        : `${achType}_${achRequirement}`;

      const achData = {
        name: achName,
        description: achDescription,
        icon: achIcon,
        type: achType,
        requirement: parseInt(achRequirement),
        reward: parseInt(achReward),
        enabled: achEnabled,
      };

      const achRef = ref(database, `achievements/${achId}`);
      await update(achRef, achData);

      setShowAchievementModal(false);
      await loadSettings();
      Alert.alert("Success", "Achievement saved successfully");
    } catch (error) {
      console.error("Error saving achievement:", error);
      Alert.alert("Error", "Failed to save achievement");
    }
  };

  // Streak Functions
  const handleUpdateDailyReward = async (value: string) => {
    try {
      const reward = parseInt(value) || 10;
      const newConfig = { ...streakConfig, dailyReward: reward };
      setStreakConfig(newConfig);

      const streakRef = ref(database, "streakConfig");
      await update(streakRef, newConfig);
    } catch (error) {
      console.error("Error updating daily reward:", error);
    }
  };

  const handleAddMilestone = () => {
    setMilestoneDays("");
    setMilestoneReward("");
    setMilestoneBadge("🔥");
    setShowMilestoneModal(true);
  };

  const handleSaveMilestone = async () => {
    try {
      if (!milestoneDays || !milestoneReward || !milestoneBadge) {
        Alert.alert("Error", "Please fill all fields");
        return;
      }

      const newMilestone = {
        days: parseInt(milestoneDays),
        reward: parseInt(milestoneReward),
        badge: milestoneBadge,
      };

      const updatedMilestones = [...streakConfig.milestones, newMilestone].sort(
        (a, b) => a.days - b.days
      );

      const newConfig = { ...streakConfig, milestones: updatedMilestones };
      setStreakConfig(newConfig);

      const streakRef = ref(database, "streakConfig");
      await update(streakRef, newConfig);

      setShowMilestoneModal(false);
      Alert.alert("Success", "Milestone added");
    } catch (error) {
      Alert.alert("Error", "Failed to add milestone");
    }
  };

  const handleDeleteMilestone = async (days: number) => {
    try {
      const updatedMilestones = streakConfig.milestones.filter(
        (m) => m.days !== days
      );
      const newConfig = { ...streakConfig, milestones: updatedMilestones };
      setStreakConfig(newConfig);

      const streakRef = ref(database, "streakConfig");
      await update(streakRef, newConfig);

      Alert.alert("Success", "Milestone deleted");
    } catch (error) {
      Alert.alert("Error", "Failed to delete milestone");
    }
  };

  // Leaderboard Functions
  const handleAddFeedbackMessage = async () => {
    if (!newFeedbackMessage.trim()) return;

    try {
      const updatedMessages = [
        ...leaderboardConfig.feedbackMessages,
        newFeedbackMessage.trim(),
      ];
      const newConfig = { ...leaderboardConfig, feedbackMessages: updatedMessages };
      setLeaderboardConfig(newConfig);

      const leaderboardRef = ref(database, "leaderboardConfig");
      await update(leaderboardRef, newConfig);

      setNewFeedbackMessage("");
      Alert.alert("Success", "Message added");
    } catch (error) {
      Alert.alert("Error", "Failed to add message");
    }
  };

  const handleDeleteFeedbackMessage = async (message: string) => {
    try {
      const updatedMessages = leaderboardConfig.feedbackMessages.filter(
        (m) => m !== message
      );
      const newConfig = { ...leaderboardConfig, feedbackMessages: updatedMessages };
      setLeaderboardConfig(newConfig);

      const leaderboardRef = ref(database, "leaderboardConfig");
      await update(leaderboardRef, newConfig);

      Alert.alert("Success", "Message deleted");
    } catch (error) {
      Alert.alert("Error", "Failed to delete message");
    }
  };

  const handleAddRandomName = async () => {
    if (!newRandomName.trim()) return;

    try {
      const updatedNames = [
        ...leaderboardConfig.randomNames,
        newRandomName.trim(),
      ];
      const newConfig = { ...leaderboardConfig, randomNames: updatedNames };
      setLeaderboardConfig(newConfig);

      const leaderboardRef = ref(database, "leaderboardConfig");
      await update(leaderboardRef, newConfig);

      setNewRandomName("");
      Alert.alert("Success", "Name added");
    } catch (error) {
      Alert.alert("Error", "Failed to add name");
    }
  };

  const handleDeleteRandomName = async (name: string) => {
    try {
      const updatedNames = leaderboardConfig.randomNames.filter((n) => n !== name);
      const newConfig = { ...leaderboardConfig, randomNames: updatedNames };
      setLeaderboardConfig(newConfig);

      const leaderboardRef = ref(database, "leaderboardConfig");
      await update(leaderboardRef, newConfig);

      Alert.alert("Success", "Name deleted");
    } catch (error) {
      Alert.alert("Error", "Failed to delete name");
    }
  };

  // Practice Config Functions
  const handleUpdatePracticeConfig = async (
    key: keyof PracticeConfig,
    value: any
  ) => {
    try {
      const newConfig = { ...practiceConfig, [key]: value };
      setPracticeConfig(newConfig);

      const practiceRef = ref(database, "practiceConfig");
      await update(practiceRef, newConfig);

      Alert.alert("Success", "Practice config updated");
    } catch (error) {
      Alert.alert("Error", "Failed to update config");
    }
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
        <Text className="text-3xl font-bold text-black dark:text-gray-50 text-center mb-2">
          General Settings
        </Text>
        <Text className="text-gray-600 dark:text-gray-300 text-center">
          Configure achievements, streaks, and app behavior
        </Text>
      </View>

      {/* Tab Buttons */}
      <View className="flex-row bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "achievements" ? "border-b-2 border-primary" : ""
            }`}
          onPress={() => setActiveTab("achievements")}
        >
          <Text
            className={`text-center font-semibold text-xs ${activeTab === "achievements" ? "text-primary" : "text-gray-600 dark:text-gray-300"
              }`}
          >
            Achievements
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "streaks" ? "border-b-2 border-primary" : ""
            }`}
          onPress={() => setActiveTab("streaks")}
        >
          <Text
            className={`text-center font-semibold text-xs ${activeTab === "streaks" ? "text-primary" : "text-gray-600 dark:text-gray-300"
              }`}
          >
            Streaks
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "leaderboard" ? "border-b-2 border-primary" : ""
            }`}
          onPress={() => setActiveTab("leaderboard")}
        >
          <Text
            className={`text-center font-semibold text-xs ${activeTab === "leaderboard" ? "text-primary" : "text-gray-600 dark:text-gray-300"
              }`}
          >
            Leaderboard
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "practice" ? "border-b-2 border-primary" : ""
            }`}
          onPress={() => setActiveTab("practice")}
        >
          <Text
            className={`text-center font-semibold text-xs ${activeTab === "practice" ? "text-primary" : "text-gray-600 dark:text-gray-300"
              }`}
          >
            Practice
          </Text>
        </TouchableOpacity>
      </View>

      {/* Achievements Tab */}
      {activeTab === "achievements" && (
        <View className="flex-1">
          <View className="p-4 flex-row justify-between items-center border-b border-gray-200 dark:border-dark-border">
            <Text className="text-lg font-bold text-black dark:text-gray-50">
              Achievements ({achievements.length})
            </Text>
            <TouchableOpacity
              className="bg-primary px-4 py-2 rounded-lg"
              onPress={handleAddAchievement}
            >
              <Text className="text-white font-bold">+ Add</Text>
            </TouchableOpacity>
          </View>

          <ScrollView className="flex-1 p-4">
            {achievements.map((achievement) => (
              <View
                key={achievement.id}
                className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-3 border border-gray-200 dark:border-dark-border"
              >
                <View className="flex-row items-center mb-2">
                  <Text className="text-3xl mr-3">{achievement.icon}</Text>
                  <View className="flex-1">
                    <Text className="text-lg font-bold text-black dark:text-gray-50">{achievement.name}</Text>
                    <Text className="text-sm text-gray-600 dark:text-gray-300">
                      {achievement.description}
                    </Text>
                  </View>
                  <View
                    className={`px-2 py-1 rounded ${achievement.enabled ? "bg-green-100" : "bg-red-100"
                      }`}
                  >
                    <Text
                      className={`text-xs font-bold ${achievement.enabled ? "text-green-700" : "text-red-700"
                        }`}
                    >
                      {achievement.enabled ? "ON" : "OFF"}
                    </Text>
                  </View>
                </View>

                <View className="bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-2">
                  <View className="flex-row justify-between mb-1">
                    <Text className="text-xs text-gray-600 dark:text-gray-300">Type:</Text>
                    <Text className="text-xs font-semibold capitalize text-gray-900 dark:text-gray-50">
                      {achievement.type}
                    </Text>
                  </View>
                  <View className="flex-row justify-between mb-1">
                    <Text className="text-xs text-gray-600 dark:text-gray-300">Requirement:</Text>
                    <Text className="text-xs font-semibold text-gray-900 dark:text-gray-50">
                      {achievement.requirement}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-xs text-gray-600 dark:text-gray-300">Reward:</Text>
                    <Text className="text-xs font-semibold text-green-600">
                      {achievement.reward} points
                    </Text>
                  </View>
                </View>

                <TouchableOpacity
                  className="bg-blue-500 py-2 rounded-lg"
                  onPress={() => handleEditAchievement(achievement)}
                >
                  <Text className="text-white text-center font-semibold">
                    Edit
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Streaks Tab */}
      {activeTab === "streaks" && (
        <ScrollView className="flex-1 p-4">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4">
            <Text className="text-xl font-bold text-black dark:text-gray-50 mb-3">Daily Reward</Text>
            <TextInput
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 p-3 rounded-xl"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              placeholder="Points per day"
              value={streakConfig.dailyReward.toString()}
              onChangeText={handleUpdateDailyReward}
              keyboardType="numeric"
            />
          </View>

          <View className="bg-white dark:bg-dark-surface rounded-xl p-4">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-xl font-bold text-black dark:text-gray-50">Milestones</Text>
              <TouchableOpacity
                className="bg-primary px-3 py-2 rounded-lg"
                onPress={handleAddMilestone}
              >
                <Text className="text-white font-bold text-sm">+ Add</Text>
              </TouchableOpacity>
            </View>

            {streakConfig.milestones.map((milestone) => (
              <View
                key={milestone.days}
                className="bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-2"
              >
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center flex-1">
                    <Text className="text-2xl mr-2">{milestone.badge}</Text>
                    <View>
                      <Text className="font-bold text-black dark:text-gray-50">{milestone.days} Days</Text>
                      <Text className="text-sm text-gray-600 dark:text-gray-300">
                        Reward: {milestone.reward} pts
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    className="bg-red-500 px-3 py-1 rounded"
                    onPress={() => handleDeleteMilestone(milestone.days)}
                  >
                    <Text className="text-white text-xs font-bold">Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      )}

      {/* Leaderboard Tab */}
      {activeTab === "leaderboard" && (
        <ScrollView className="flex-1 p-4">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4">
            <Text className="text-xl font-bold text-black dark:text-gray-50 mb-3">Feedback Messages</Text>
            <View className="flex-row mb-3">
              <TextInput
                placeholderTextColor="#6B7280"
                className="flex-1 bg-gray-100 dark:bg-gray-700 p-3 rounded-xl mr-2"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Add new message"
                value={newFeedbackMessage}
                onChangeText={setNewFeedbackMessage}
              />
              <TouchableOpacity
                className="bg-primary px-4 py-3 rounded-xl"
                onPress={handleAddFeedbackMessage}
              >
                <Text className="text-white font-bold">+</Text>
              </TouchableOpacity>
            </View>

            {leaderboardConfig.feedbackMessages.map((message, idx) => (
              <View
                key={idx}
                className="flex-row items-center justify-between bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-2"
              >
                <Text className="flex-1 text-gray-700 dark:text-gray-200">{message}</Text>
                <TouchableOpacity
                  className="bg-red-500 px-3 py-1 rounded ml-2"
                  onPress={() => handleDeleteFeedbackMessage(message)}
                >
                  <Text className="text-white text-xs font-bold">Delete</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>

          <View className="bg-white dark:bg-dark-surface rounded-xl p-4">
            <Text className="text-xl font-bold mb-3 text-gray-900 dark:text-gray-50">Random Names</Text>
            <View className="flex-row mb-3">
              <TextInput
                placeholderTextColor="#6B7280"
                className="flex-1 bg-gray-100 dark:bg-gray-700 p-3 rounded-xl mr-2"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Add new name"
                value={newRandomName}
                onChangeText={setNewRandomName}
              />
              <TouchableOpacity
                className="bg-primary px-4 py-3 rounded-xl"
                onPress={handleAddRandomName}
              >
                <Text className="text-white font-bold">+</Text>
              </TouchableOpacity>
            </View>

            {leaderboardConfig.randomNames.map((name, idx) => (
              <View
                key={idx}
                className="flex-row items-center justify-between bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-2"
              >
                <Text className="flex-1 text-gray-700 dark:text-gray-200">{name}</Text>
                <TouchableOpacity
                  className="bg-red-500 px-3 py-1 rounded ml-2"
                  onPress={() => handleDeleteRandomName(name)}
                >
                  <Text className="text-white text-xs font-bold">Delete</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        </ScrollView>
      )}

      {/* Practice Tab */}
      {activeTab === "practice" && (
        <ScrollView className="flex-1 p-4">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4">
            <Text className="text-xl font-bold text-black dark:text-gray-50 mb-4">Practice Defaults</Text>

            <View className="mb-4">
              <Text className="text-sm font-semibold text-black dark:text-gray-50 mb-2">
                Questions per Level:
              </Text>
              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-3 rounded-xl"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="10"
                value={practiceConfig.questionsPerLevel.toString()}
                onChangeText={(value) =>
                  handleUpdatePracticeConfig(
                    "questionsPerLevel",
                    parseInt(value) || 10
                  )
                }
                keyboardType="numeric"
              />
            </View>

            <View className="mb-4">
              <Text className="text-sm font-semibold text-black dark:text-gray-50 mb-2">
                Default Time Limit (minutes):
              </Text>
              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-3 rounded-xl"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="30"
                value={practiceConfig.defaultTimeLimit.toString()}
                onChangeText={(value) =>
                  handleUpdatePracticeConfig(
                    "defaultTimeLimit",
                    parseInt(value) || 30
                  )
                }
                keyboardType="numeric"
              />
            </View>

            <View className="flex-row items-center justify-between bg-gray-100 dark:bg-gray-700 p-4 rounded-xl">
              <View className="flex-1">
                <Text className="font-semibold text-black dark:text-gray-50">Enable Level Locks</Text>
                <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">
                  Users must unlock levels progressively
                </Text>
              </View>
              <Switch
                value={practiceConfig.enableLevelLocks}
                onValueChange={(value) =>
                  handleUpdatePracticeConfig("enableLevelLocks", value)
                }
              />
            </View>
          </View>
        </ScrollView>
      )}

      {/* Achievement Modal */}
      <Modal
        visible={showAchievementModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowAchievementModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <ScrollView>
            <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6 mt-20">
              <Text className="text-xl font-bold text-black dark:text-gray-50 mb-4">
                {editingAchievement ? "Edit" : "Add"} Achievement
              </Text>

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Name"
                value={achName}
                onChangeText={setAchName}
              />

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Description"
                value={achDescription}
                onChangeText={setAchDescription}
              />

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Icon (emoji)"
                value={achIcon}
                onChangeText={setAchIcon}
              />

              <View className="mb-3">
                <Text className="text-sm font-semibold text-black dark:text-gray-50 mb-2">Type:</Text>
                <View className="flex-row gap-2 flex-wrap">
                  {(["streak", "level", "points", "battles"] as const).map(
                    (type) => (
                      <TouchableOpacity
                        key={type}
                        className={`px-3 py-2 rounded-xl ${achType === type ? "bg-primary" : "bg-gray-200 dark:bg-gray-600"
                          }`}
                        onPress={() => setAchType(type)}
                      >
                        <Text
                          className={`text-sm font-bold capitalize ${achType === type ? "text-white" : "text-gray-700 dark:text-gray-200"
                            }`}
                        >
                          {type}
                        </Text>
                      </TouchableOpacity>
                    )
                  )}
                </View>
              </View>

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Requirement (e.g., 7 for 7 days)"
                value={achRequirement}
                onChangeText={setAchRequirement}
                keyboardType="numeric"
              />

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Reward (points)"
                value={achReward}
                onChangeText={setAchReward}
                keyboardType="numeric"
              />

              <View className="flex-row items-center justify-between mb-4 bg-gray-100 dark:bg-gray-700 p-4 rounded-xl">
                <Text className="font-semibold text-black dark:text-gray-50">Enabled</Text>
                <Switch value={achEnabled} onValueChange={setAchEnabled} />
              </View>

              <View className="flex-row gap-3">
                <TouchableOpacity
                  className="flex-1 bg-gray-300 py-3 rounded-xl"
                  onPress={() => setShowAchievementModal(false)}
                >
                  <Text className="text-center font-bold text-gray-900">Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="flex-1 bg-primary py-3 rounded-xl"
                  onPress={handleSaveAchievement}
                >
                  <Text className="text-white text-center font-bold">Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Milestone Modal */}
      <Modal
        visible={showMilestoneModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowMilestoneModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6">
            <Text className="text-xl font-bold mb-4 text-black dark:text-gray-50">Add Milestone</Text>

            <TextInput
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              placeholder="Days (e.g., 7)"
              value={milestoneDays}
              onChangeText={setMilestoneDays}
              keyboardType="numeric"
            />

            <TextInput
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              placeholder="Reward (points)"
              value={milestoneReward}
              onChangeText={setMilestoneReward}
              keyboardType="numeric"
            />

            <TextInput
              placeholderTextColor="#6B7280"
              className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
              style={{ color: isDark ? "#F9FAFB" : "#000000" }}
              placeholder="Badge (emoji)"
              value={milestoneBadge}
              onChangeText={setMilestoneBadge}
            />

            <View className="flex-row gap-3">
              <TouchableOpacity
                className="flex-1 bg-gray-300 py-3 rounded-xl"
                onPress={() => setShowMilestoneModal(false)}
              >
                <Text className="text-center font-bold text-gray-900">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                className="flex-1 bg-primary py-3 rounded-xl"
                onPress={handleSaveMilestone}
              >
                <Text className="text-white text-center font-bold">Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
