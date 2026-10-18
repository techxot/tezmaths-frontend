import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { get, ref } from "firebase/database";
import React, { useCallback, useState, useRef, useEffect } from "react";
import {
  Alert,
  BackHandler,
  Image,
  SafeAreaView,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";
import { useGuestMode } from "../../utils/GuestModeContext";
import RegistrationPromptModal from "../../components/RegistrationPromptModal";
import UserListenerService from "../../utils/UserListenerService";

const LEVELS_CACHE_KEY = "availableQuizLevels";
const LEVELS_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days

export default function LevelSelect() {
  const router = useRouter();
  const { isDark } = useTheme(); // Ensure ThemeContext is active for dark: class support
  const { isGuest, showRegistrationPrompt } = useGuestMode();
  const [guestPromptVisible, setGuestPromptVisible] = useState(false);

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
          <Text className="text-xl font-bold text-black dark:text-gray-50 mt-2">
            Opening Levels...
          </Text>
          <Text className="text-sm text-gray-600 dark:text-gray-300 mt-1">
            Preparing your math adventure
          </Text>
        </View>
      </View>
    );
  };

  const loadAvailableLevels = useCallback(async () => {
    try {
      // L1: AsyncStorage levels cache (7-day TTL) — instant on every revisit
      const cached = await AsyncStorage.getItem(LEVELS_CACHE_KEY);
      const cachedTime = await AsyncStorage.getItem(`${LEVELS_CACHE_KEY}-time`);
      const age = cachedTime ? Date.now() - parseInt(cachedTime, 10) : Infinity;

      if (cached && age < LEVELS_CACHE_TTL) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as number[];
        }
        // Empty cache — fall through to API to refresh
      }

      // L2: REST API (server-cached, zero Firebase bandwidth)
      // Questions are loaded on-demand by quiz-screen via QuizCacheService
      const { contentApi } = await import("../../utils/contentApi");
      const levelsData = await contentApi.getQuizLevels();
      if (!levelsData) return [];

      const allLevels = Object.keys(levelsData)
        .map(Number)
        .filter((n) => !isNaN(n))
        .sort((a, b) => a - b);

      if (allLevels.length === 0) return [];

      // Ensure levels are continuous starting from 1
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
      // No user yet — but still load available levels for guest users
      // Levels are fetched from API which works with anonymous tokens
      try {
        const levels = await loadAvailableLevels();
        setAvailableLevels(levels);

        // Even without a uid, try to restore guest progress from AsyncStorage.
        // This handles the case where auth.currentUser is momentarily null during
        // screen transitions while the anonymous session is still valid on-device.
        const [guestLevelRaw, guestCompletedRaw] = await Promise.all([
          AsyncStorage.getItem('guestCurrentLevel'),
          AsyncStorage.getItem('guestCompletedLevels'),
        ]);

        console.log('[GUEST-PROGRESS] early-return path — uid=null, guestCurrentLevel:', guestLevelRaw, 'guestCompletedLevels:', guestCompletedRaw);
        let guestCurrentLevel = levels.length > 0 ? levels[0] : 1;
        let guestCompletedLevels: number[] = [];

        if (guestCompletedRaw) {
          try {
            const raw: Record<string, boolean> = JSON.parse(guestCompletedRaw);
            Object.entries(raw).forEach(([level, isCompleted]) => {
              if (isCompleted === true) {
                const levelNum = parseInt(level, 10);
                if (levels.includes(levelNum)) {
                  guestCompletedLevels.push(levelNum);
                }
              }
            });
          } catch {
            // malformed JSON — treat as no completed levels
          }
        }

        if (guestLevelRaw) {
          const parsed = parseInt(guestLevelRaw, 10);
          if (!isNaN(parsed) && levels.includes(parsed)) {
            guestCurrentLevel = parsed;
          }
        }

        if (guestCompletedLevels.length > 0 || guestLevelRaw) {
          // Guest has prior progress — restore it, capped at the guest level limit
          const GUEST_LEVEL_LIMIT = 2;
          if (guestCurrentLevel > GUEST_LEVEL_LIMIT) {
            guestCurrentLevel = GUEST_LEVEL_LIMIT;
          }
          setCompletedLevels(guestCompletedLevels);
          setCurrentLevel(guestCurrentLevel);
        } else if (levels.length > 0) {
          setCurrentLevel(levels[0]);
        }
      } catch {
        // ignore
      }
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
      let userData = cachedUserRaw ? JSON.parse(cachedUserRaw) : null;
      if (!userData || !userData.completedLevels) {
        const listenerData = UserListenerService.getInstance().getLastData();
        if (listenerData && Object.keys(listenerData).length > 0) {
          userData = { ...userData, ...listenerData };
        }
      }

      // For anonymous/guest users, always prefer guest-specific progress keys
      // over userData (which may exist from quiz-screen caching highScore etc.)
      // userData.currentLevel is unreliable for guests — only guest keys are authoritative.
      if (auth.currentUser?.isAnonymous) {
        const [guestLevelRaw, guestCompletedRaw] = await Promise.all([
          AsyncStorage.getItem('guestCurrentLevel'),
          AsyncStorage.getItem('guestCompletedLevels'),
        ]);
        console.log('[GUEST-PROGRESS] anonymous user override — guestCurrentLevel:', guestLevelRaw, 'guestCompletedLevels:', guestCompletedRaw);
        let guestCurrentLevel = levels.length > 0 ? levels[0] : 1;
        let guestCompletedLevels: number[] = [];

        if (guestCompletedRaw) {
          try {
            const raw: Record<string, boolean> = JSON.parse(guestCompletedRaw);
            Object.entries(raw).forEach(([level, isCompleted]) => {
              if (isCompleted === true) {
                const levelNum = parseInt(level, 10);
                if (levels.includes(levelNum)) {
                  guestCompletedLevels.push(levelNum);
                }
              }
            });
          } catch {
            // malformed JSON — treat as no completed levels
          }
        }

        if (guestLevelRaw) {
          const parsed = parseInt(guestLevelRaw, 10);
          if (!isNaN(parsed) && levels.includes(parsed)) {
            guestCurrentLevel = parsed;
          }
        }

        // Cap guest currentLevel at the guest limit (level 2).
        // When a guest completes level 2, quiz-screen writes guestCurrentLevel="3"
        // but guests cannot play beyond level 2 — clamp it so "Continue" doesn't
        // show level 3.
        const GUEST_LEVEL_LIMIT = 2;
        if (guestCurrentLevel > GUEST_LEVEL_LIMIT) {
          guestCurrentLevel = GUEST_LEVEL_LIMIT;
        }

        setCompletedLevels(guestCompletedLevels);
        setCurrentLevel(guestCurrentLevel);
        setIsLoading(false);
        return;
      }

      if (userData) {
        let completedLevelsArray: number[] = [];
        if (userData.completedLevels) {
          const raw = userData.completedLevels;
          if (Array.isArray(raw)) {
            // Can be number[] (from appData cache: [1, 2, 3])
            // OR boolean[] (from Firebase RTDB index-based: [null, true, true, ...])
            raw.forEach((val, idx) => {
              if (typeof val === "number" && levels.includes(val)) {
                completedLevelsArray.push(val);
              } else if (val === true && levels.includes(idx)) {
                completedLevelsArray.push(idx);
              }
            });
          } else if (typeof raw === "object" && raw !== null) {
            // Firebase stores completedLevels as { "3": true, "5": true }
            Object.entries(raw).forEach(([level, isCompleted]) => {
              if (isCompleted === true) {
                const levelNum = parseInt(level, 10);
                if (levels.includes(levelNum)) {
                  completedLevelsArray.push(levelNum);
                }
              }
            });
          }
        }
        setCompletedLevels(completedLevelsArray);

        const maxAvailableLevel = levels.length > 0 ? levels[levels.length - 1] : 1;
        let userCurrentLevel = userData.currentLevel || 1;

        if (userCurrentLevel > maxAvailableLevel) {
          userCurrentLevel = maxAvailableLevel;
        } else if (!levels.includes(userCurrentLevel)) {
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
            // All levels are completed! Stay on the highest level so all levels remain unlocked
            userCurrentLevel = maxAvailableLevel;
          }
        }

        setCurrentLevel(userCurrentLevel);
      } else {
        // userData is null — this is always the case for anonymous/guest users.
        // Check whether a previous guest session wrote progress keys.
        if (auth.currentUser?.isAnonymous) {
          const [guestLevelRaw, guestCompletedRaw] = await Promise.all([
            AsyncStorage.getItem('guestCurrentLevel'),
            AsyncStorage.getItem('guestCompletedLevels'),
          ]);

          let guestCurrentLevel = levels.length > 0 ? levels[0] : 1;
          let guestCompletedLevels: number[] = [];

          if (guestCompletedRaw) {
            try {
              const raw: Record<string, boolean> = JSON.parse(guestCompletedRaw);
              // Same parsing logic as the userData.completedLevels object branch above
              Object.entries(raw).forEach(([level, isCompleted]) => {
                if (isCompleted === true) {
                  const levelNum = parseInt(level, 10);
                  if (levels.includes(levelNum)) {
                    guestCompletedLevels.push(levelNum);
                  }
                }
              });
            } catch {
              // malformed JSON — treat as no completed levels
            }
          }

          if (guestLevelRaw) {
            const parsed = parseInt(guestLevelRaw, 10);
            if (!isNaN(parsed) && levels.includes(parsed)) {
              guestCurrentLevel = parsed;
            }
          }

          setCompletedLevels(guestCompletedLevels);
          setCurrentLevel(guestCurrentLevel);
        } else {
          // Non-guest, no userData cache yet — default to first level
          if (levels.length > 0) {
            setCurrentLevel(levels[0]);
          }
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
      <SafeAreaView className="flex-1 bg-background dark:bg-dark-bg">
        <View className="flex-1 bg-background dark:bg-dark-bg">
          <LinearGradient
            colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
            className="h-[72px]"
          >
            <View className="flex-1 flex-row items-center justify-center px-5">
              <View className="w-[42px] h-[42px] rounded-full bg-white/15 border border-white/30 items-center justify-center mr-3">
                <Image
                  source={require("../../assets/icons/quiz.png")}
                  style={{ width: 20, height: 20 }}
                  tintColor="#FFFFFF"
                />
              </View>
              <Text className="text-white text-[22px] font-black tracking-tight">
                Daily Speed Challenge
              </Text>
            </View>
          </LinearGradient>

          <View className="flex-1 justify-center">
            <AnimatedProgressBar />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background dark:bg-dark-bg">
      <View className="flex-1 bg-background dark:bg-dark-bg">
        <LinearGradient
          colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
          className="h-[72px]"
        >
          <View className="flex-1 flex-row items-center justify-center px-5">
            <View className="w-[42px] h-[42px] rounded-full bg-white/15 border border-white/30 items-center justify-center mr-3">
              <Image
                source={require("../../assets/icons/quiz.png")}
                style={{ width: 20, height: 20 }}
                tintColor="#FFFFFF"
              />
            </View>
            <Text className="text-white text-[22px] font-black tracking-tight">Daily Speed Challenge</Text>
          </View>
        </LinearGradient>
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          <View className="relative py-12">
            <View className="absolute w-2 left-1/2 top-12 -translate-x-0.5 bg-black dark:bg-gray-600 h-full"></View>

            {/* Continue Button */}
            <View className="px-6 mb-8">
              <TouchableOpacity
                onPress={handleContinue}
                className="bg-primary rounded-2xl px-8 py-2"
                disabled={navigationInProgressRef.current || isLoading}
              >
                <Text className="text-white text-lg font-bold text-center">
                  {completedLevels.length >= availableLevels.length && availableLevels.length > 0
                    ? `Play Level ${currentLevel}`
                    : `Continue Level ${currentLevel}`}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Select Level Section */}
            <View className="items-center mb-8">
              <View className="border-4 border-black dark:border-dark-border rounded-full w-40 h-40 justify-center items-center bg-white dark:bg-dark-surface">
                <Text className="text-white bg-black dark:bg-gray-700 rounded-xl px-4 py-2 text-lg font-bold text-center">
                  Select Level
                </Text>
              </View>
            </View>

            {/* Level Buttons */}
            <View className="flex flex-col gap-4">
              {availableLevels.map((level) => {
                const isCompleted = completedLevels.includes(level);
                const isCurrent = level === currentLevel;
                const isAllCompleted = availableLevels.length > 0 && availableLevels.every((l) => completedLevels.includes(l));
                const isUnlocked = isCompleted || isAllCompleted || level <= currentLevel;
                // Guests can only access the first 2 levels
                const isLockedForGuest = isGuest && level > 2;

                return (
                  <View key={level} className="items-center mb-4">
                    <TouchableOpacity
                      className={`w-16 h-16 rounded-full justify-center items-center border-2 border-white shadow-lg ${
                        isLockedForGuest
                          ? "bg-gray-400 dark:bg-gray-700"
                          : isUnlocked
                            ? "bg-primary"
                            : "bg-gray-300 dark:bg-gray-600"
                      }`}
                      onPress={() => {
                        if (isLockedForGuest) {
                          showRegistrationPrompt("Register to unlock all 64 levels");
                          setGuestPromptVisible(true);
                          return;
                        }
                        isUnlocked && handleLevelSelect(level);
                      }}
                      disabled={
                        (!isUnlocked && !isLockedForGuest) ||
                        navigationInProgressRef.current ||
                        isLoading
                      }
                    >
                      {isLockedForGuest ? (
                        <Ionicons name="lock-closed" size={22} color="#ffffff" />
                      ) : (
                        <Text
                          className={`text-2xl font-bold ${
                            isUnlocked || isCompleted || isCurrent
                              ? "text-white"
                              : "text-gray-500 dark:text-gray-400"
                          }`}
                        >
                          {level}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </View>

      <RegistrationPromptModal
        visible={guestPromptVisible}
        onClose={() => setGuestPromptVisible(false)}
        onRegister={() => {
          setGuestPromptVisible(false);
          router.push("/signup");
        }}
        reason="Register to unlock all 64 levels"
      />
    </SafeAreaView>
  );
}
