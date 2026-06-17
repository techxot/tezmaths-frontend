import { useFocusEffect } from "@react-navigation/native";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { get, ref } from "firebase/database";
import React, { useCallback, useState, useRef, useEffect } from "react";
import {
  Alert,
  BackHandler,
  Image,
  ImageBackground,
  SafeAreaView,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { DataManager } from "../../utils/DataManager";

const LEVELS_CACHE_KEY = "availableQuizLevels";
const LEVELS_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days

export default function LevelSelect() {
  const router = useRouter();

  // State variables
  const [currentLevel, setCurrentLevel] = useState(1);
  const [completedLevels, setCompletedLevels] = useState<number[]>([]);
  const [availableLevels, setAvailableLevels] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Screen state management
  const isScreenActiveRef = useRef(true);
  const soundStartedRef = useRef(false);
  const navigationInProgressRef = useRef(false);

  // Animated progress bar component
  const AnimatedProgressBar = () => {
    return (
      <View className="w-full px-8 py-6">
        <View className="items-center mb-4">
          <Image
            source={require("../../assets/icons/quiz.png")}
            style={{ width: 40, height: 40 }}
            tintColor="#FF6B35"
          />
          <Text className="text-xl font-bold text-black mt-2">
            Opening Levels...
          </Text>
          <Text className="text-sm text-gray-600 mt-1">
            Preparing your math adventure
          </Text>
        </View>
      </View>
    );
  };

  const QUIZ_TIME_LIMIT_LOCAL = 15; // mirrors QUIZ_TIME_LIMIT in quiz-screen

  const buildPoolsFromRawQuizzes = (rawQuizzes: Record<string, any>) => {
    const levelsSet = new Set<number>();
    const levelPools: Record<number, { pool: any[]; maxDisplay: number }> = {};

    Object.entries(rawQuizzes).forEach(([key, quiz]: [string, any]) => {
      if (!quiz?.level) return;
      const lvl = Number(quiz.level);
      levelsSet.add(lvl);

      if (Array.isArray(quiz.questions)) {
        if (!levelPools[lvl]) levelPools[lvl] = { pool: [], maxDisplay: 5 };
        if (quiz.maxDisplayQuestions) {
          levelPools[lvl].maxDisplay = Math.max(1, parseInt(quiz.maxDisplayQuestions));
        }
        quiz.questions.forEach((q: any, idx: number) => {
          levelPools[lvl].pool.push({
            id: q.id || `${key}-${idx}`,
            questionText: q.questionText,
            correctAnswer: q.correctAnswer?.toString() ?? "",
            explanation: q.explanation || "",
            point: lvl,
            timeLimit: QUIZ_TIME_LIMIT_LOCAL,
          });
        });
      }
    });

    return { levelsSet, levelPools };
  };

  const warmAllPools = (levelPools: Record<number, { pool: any[]; maxDisplay: number }>) => {
    Object.entries(levelPools).forEach(([lvlStr, { pool, maxDisplay }]) => {
      const lvl = Number(lvlStr);
      if (pool.length === 0) return;
      DataManager.setQuizQuestions(lvl, pool);
      DataManager.setQuizMaxDisplay(lvl, maxDisplay);
      // Fire-and-forget writes — don't block the UI
      const poolKey = `quiz-pool-${lvl}`;
      AsyncStorage.setItem(poolKey, JSON.stringify({ pool, maxDisplay })).catch(() => { });
      AsyncStorage.setItem(`${poolKey}-time`, Date.now().toString()).catch(() => { });
    });
  };

  const loadAvailableLevels = useCallback(async () => {
    try {
      // L1: AsyncStorage levels cache — instant on every revisit after first load
      const cached = await AsyncStorage.getItem(LEVELS_CACHE_KEY);
      const cachedTime = await AsyncStorage.getItem(`${LEVELS_CACHE_KEY}-time`);
      const age = cachedTime ? Date.now() - parseInt(cachedTime, 10) : Infinity;

      if (cached && age < LEVELS_CACHE_TTL) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Opportunistically warm pools from cachedQuizzes if DataManager is cold
          const firstLevel = parsed[0];
          if (!DataManager.getQuizQuestions(firstLevel)) {
            AsyncStorage.getItem("cachedQuizzes").then((raw) => {
              if (!raw) return;
              try {
                const { levelPools } = buildPoolsFromRawQuizzes(JSON.parse(raw));
                warmAllPools(levelPools);
              } catch (_) { }
            }).catch(() => { });
          }
          return parsed as number[];
        }
      }

      // L1.5: home.tsx already fetched quizzes — reuse its cache, no Firebase needed.
      try {
        const cachedAllRaw = await AsyncStorage.getItem("cachedQuizzes");
        if (cachedAllRaw) {
          const allQuizzes = JSON.parse(cachedAllRaw);
          const { levelsSet, levelPools } = buildPoolsFromRawQuizzes(allQuizzes);

          warmAllPools(levelPools);

          const allLevels = Array.from(levelsSet).sort((a, b) => a - b);
          if (allLevels.length > 0) {
            const continuousLevels: number[] = [];
            let expected = 1;
            for (const level of allLevels) {
              if (level === expected) { continuousLevels.push(level); expected++; }
              else if (level > expected) break;
            }
            if (continuousLevels.length > 0) {
              AsyncStorage.setItem(LEVELS_CACHE_KEY, JSON.stringify(continuousLevels)).catch(() => { });
              AsyncStorage.setItem(`${LEVELS_CACHE_KEY}-time`, Date.now().toString()).catch(() => { });
              return continuousLevels;
            }
          }
        }
      } catch (_) { }

      // L2: Firebase — only hits if both caches are cold/expired
      const snapshot = await get(ref(database, "quizzes"));
      if (!snapshot.exists()) return [];

      const rawQuizzes: Record<string, any> = {};
      snapshot.forEach((child) => { rawQuizzes[child.key!] = child.val(); });

      const { levelsSet, levelPools } = buildPoolsFromRawQuizzes(rawQuizzes);

      warmAllPools(levelPools);

      const allLevels = Array.from(levelsSet).sort((a, b) => a - b);
      if (allLevels.length === 0) return [];

      const continuousLevels: number[] = [];
      let expected = 1;
      for (const level of allLevels) {
        if (level === expected) { continuousLevels.push(level); expected++; }
        else if (level > expected) break;
      }

      if (continuousLevels.length > 0) {
        await AsyncStorage.setItem(LEVELS_CACHE_KEY, JSON.stringify(continuousLevels));
        await AsyncStorage.setItem(`${LEVELS_CACHE_KEY}-time`, Date.now().toString());
      }

      return continuousLevels;
    } catch {
      return [];
    }
  }, []);

  const loadUserData = useCallback(async () => {
    const userId = auth.currentUser?.uid;
    if (!userId) {
      setIsLoading(false);
      return;
    }

    try {
      setIsLoading(true);

      const levels = await loadAvailableLevels();
      setAvailableLevels(levels);

      if (levels.length === 0) {
        Alert.alert("No Levels", "No quiz levels are available at the moment.");
        setIsLoading(false);
        return;
      }

      const cachedUserRaw = await AsyncStorage.getItem("userData");
      const userData = cachedUserRaw ? JSON.parse(cachedUserRaw) : null;

      if (userData) {
        let completedLevelsArray: number[] = [];
        if (userData.completedLevels) {
          const raw = userData.completedLevels;
          if (Array.isArray(raw)) {
            // appData cache stores completedLevels as number[]
            completedLevelsArray = raw.filter((l: number) => levels.includes(l));
          } else if (typeof raw === "object") {
            // Firebase stores completedLevels as { "3": true, "5": true }
            Object.entries(raw).forEach(([level, isCompleted]) => {
              if (isCompleted === true) {
                const levelNum = parseInt(level);
                if (levels.includes(levelNum)) {
                  completedLevelsArray.push(levelNum);
                }
              }
            });
          }
        }
        setCompletedLevels(completedLevelsArray);

        let userCurrentLevel = userData.currentLevel || 1;

        if (!levels.includes(userCurrentLevel)) {
          userCurrentLevel = levels[0];
        }

        if (completedLevelsArray.includes(userCurrentLevel)) {
          let foundNext = false;
          for (const level of levels) {
            if (!completedLevelsArray.includes(level)) {
              userCurrentLevel = level;
              foundNext = true;
              break;
            }
          }

          if (!foundNext) {
            userCurrentLevel = levels[levels.length - 1];
          }
        }

        setCurrentLevel(userCurrentLevel);
      } else {
        if (levels.length > 0) {
          setCurrentLevel(levels[0]);
        }
      }

      setIsLoading(false);
    } catch (error) {
      Alert.alert("Error", "Failed to load level data. Please try again.");
      setIsLoading(false);
    }
  }, [loadAvailableLevels]);

  // Sound management functions
  const startLevelSound = useCallback(async () => {
    if (
      !isScreenActiveRef.current ||
      soundStartedRef.current ||
      navigationInProgressRef.current
    ) {
      return;
    }

    try {
      await SoundManager.playSound("levelSoundEffect", {
        isLooping: true,
        volume: 0.7,
      });
      soundStartedRef.current = true;
    } catch (error) {
      console.error("[LEVEL-SELECT] Error starting sound:", error);
    }
  }, []);

  const stopLevelSound = useCallback(async () => {
    if (!soundStartedRef.current) return;

    try {
      await SoundManager.stopSoundWithFade("levelSoundEffect", 300);
      soundStartedRef.current = false;
    } catch (error) {
      console.error("[LEVEL-SELECT] Error stopping sound:", error);
    }
  }, []);

  const nukeAllSounds = useCallback(async () => {
    try {
      await SoundManager.nukeSounds();
      soundStartedRef.current = false;
    } catch (error) {
      console.error("[LEVEL-SELECT] Nuclear cleanup error:", error);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      isScreenActiveRef.current = true;
      navigationInProgressRef.current = false;
      soundStartedRef.current = false;

      loadUserData();

      const soundTimer = setTimeout(() => {
        if (!isLoading) {
          startLevelSound();
        }
      }, 100);

      return () => {
        isScreenActiveRef.current = false;
        navigationInProgressRef.current = true;
        clearTimeout(soundTimer);
        nukeAllSounds();
      };
    }, [loadUserData, startLevelSound, nukeAllSounds])
  );

  // Navigation handlers
  const handleLevelSelect = useCallback(
    async (level: number) => {
      if (navigationInProgressRef.current || isLoading) return;

      try {
        navigationInProgressRef.current = true;
        isScreenActiveRef.current = false;
        await nukeAllSounds();

        router.push({
          pathname: "/user/quiz-screen",
          params: {
            level: level.toString(),
            isSelectedLevel: "true",
          },
        });
      } catch (error) {
        console.error("[LEVEL-SELECT] Navigation error:", error);
        navigationInProgressRef.current = false;
        isScreenActiveRef.current = true;
      }
    },
    [router, nukeAllSounds, isLoading]
  );

  const handleContinue = useCallback(() => {
    handleLevelSelect(currentLevel);
  }, [currentLevel, handleLevelSelect]);

  // ── FIX: Back always goes to /user/home, never into the quiz-flow stack.
  // Previously router.back() could land on mode-selection or results screens
  // depending on how the user navigated here.
  const handleBack = useCallback(async () => {
    if (navigationInProgressRef.current || isLoading) return;
    try {
      navigationInProgressRef.current = true;
      isScreenActiveRef.current = false;
      await nukeAllSounds();
      router.replace("/user/home");
    } catch (error) {
      router.replace("/user/home");
    }
  }, [router, nukeAllSounds, isLoading]);

  useEffect(() => {
    const onBackPress = () => {
      handleBack();
      return true;
    };

    const sub = BackHandler.addEventListener("hardwareBackPress", onBackPress);
    return () => sub.remove();
  }, [handleBack]);

  useEffect(() => {
    return () => {
      isScreenActiveRef.current = false;
      navigationInProgressRef.current = true;
      SoundManager.nukeSounds().catch(console.error);
    };
  }, []);

  // Start sound when loading completes
  useEffect(() => {
    if (!isLoading && isScreenActiveRef.current) {
      const timer = setTimeout(() => {
        startLevelSound();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isLoading, startLevelSound]);

  // Show loading screen while fetching data
  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-white">
        <View className="flex-1 bg-white">
          <ImageBackground
            source={require("../../assets/gradient.jpg")}
            style={{ overflow: "hidden", marginTop: 20 }}
          >
            <View className="px-4 py-4">
              <View className="flex-row justify-center items-center gap-2">
                <Image
                  source={require("../../assets/icons/quiz.png")}
                  style={{ width: 24, height: 24 }}
                  tintColor="#FF6B35"
                />
                <Text className="text-white text-3xl font-black">
                  Daily Speed Challenge
                </Text>
              </View>
            </View>
          </ImageBackground>

          <View className="flex-1 justify-center">
            <AnimatedProgressBar />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-1 bg-white">
        <ImageBackground
          source={require("../../assets/gradient.jpg")}
          style={{ overflow: "hidden", marginTop: 20 }}
        >
          <View className="px-4 py-4">
            <View className="flex-row justify-center items-center gap-2">
              <Image
                source={require("../../assets/icons/quiz.png")}
                style={{ width: 24, height: 24 }}
                tintColor="#FF6B35"
              />
              <Text className="text-white text-3xl font-black">Daily Speed Challenge</Text>
            </View>
          </View>
        </ImageBackground>
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          <View className="relative py-12">
            <View className="absolute w-2 left-1/2 top-12 -translate-x-0.5 bg-black h-full"></View>

            {/* Continue Button */}
            <View className="px-6 mb-8">
              <TouchableOpacity
                onPress={handleContinue}
                className="bg-primary rounded-2xl px-8 py-2"
                disabled={navigationInProgressRef.current || isLoading}
              >
                <Text className="text-white text-lg font-bold text-center">
                  Continue Level {currentLevel}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Select Level Section */}
            <View className="items-center mb-8">
              <View className="border-4 border-black rounded-full w-40 h-40 justify-center items-center bg-white">
                <Text className="text-white bg-black rounded-xl px-4 py-2 text-lg font-bold text-center">
                  Select Level
                </Text>
              </View>
            </View>

            {/* Level Buttons */}
            <View className="flex flex-col gap-4">
              {availableLevels.map((level) => {
                const isCompleted = completedLevels.includes(level);
                const isCurrent = level === currentLevel;
                const isUnlocked = level <= currentLevel;

                return (
                  <View key={level} className="items-center mb-4">
                    <TouchableOpacity
                      className={`w-16 h-16 rounded-full justify-center items-center border-2 border-white shadow-lg ${isCompleted
                        ? "bg-green-500"
                        : isCurrent
                          ? "bg-primary"
                          : isUnlocked
                            ? "bg-primary"
                            : "bg-gray-300"
                        }`}
                      onPress={() => isUnlocked && handleLevelSelect(level)}
                      disabled={
                        !isUnlocked ||
                        navigationInProgressRef.current ||
                        isLoading
                      }
                    >
                      <Text
                        className={`text-2xl font-bold ${isUnlocked || isCompleted || isCurrent
                          ? "text-white"
                          : "text-gray-500"
                          }`}
                      >
                        {level}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}
