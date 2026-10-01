import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { get, ref, update } from "firebase/database";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  AppStateStatus,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  Modal,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Circle } from "react-native-svg";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { adService } from "../../utils/adService";
import * as FB from "../../utils/firebaseService";
import { updateUserStreak } from "../../utils/streakManager";
import { useAds } from "../../utils/adContext";
import GameOverAdPopup from "../../components/gameOverAdPopup";
import { DataManager } from "../../utils/DataManager";
import { useTheme } from "../../contexts/ThemeContext";

const QUESTIONS_CACHE_DURATION = 24 * 60 * 60 * 1000;
const AUTO_ADVANCE_LEVELS = true;
const PRACTICE_QUESTIONS_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days

const shuffleArray = <T,>(array: T[]): T[] => {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

interface Question {
  id: string;
  question: string;
  answer: number;
}

const CircularProgress = React.memo(
  ({
    size,
    progress,
    strokeWidth,
    color,
    text,
  }: {
    size: number;
    progress: number;
    strokeWidth: number;
    color: string;
    text?: string;
  }) => {
    const radius = (size - strokeWidth) / 2;
    const circumference = radius * 2 * Math.PI;
    const strokeDashoffset = circumference * (1 - progress);

    return (
      <View style={{ position: "relative", width: size, height: size }}>
        <Svg width={size} height={size}>
          <Circle
            stroke="#e0e0e0"
            fill="none"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={strokeWidth}
          />
          <Circle
            stroke={color}
            fill="none"
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={strokeWidth}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            rotation="-90"
            origin={`${size / 2}, ${size / 2}`}
          />
        </Svg>
        {text && (
          <View
            style={{
              position: "absolute",
              top: 0, left: 0, right: 0, bottom: 0,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Text className="font-bold text-base text-primary">{text}</Text>
          </View>
        )}
      </View>
    );
  }
);

export default function PracticeSession() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { isDark } = useTheme();
  const { topicId, topicName, topicSymbol, duration, level, reload, remainingTime, sessionQuestionsAttempted } = params as {
    topicId: string; topicName: string; topicSymbol: string;
    duration: string; level: string; reload?: string; remainingTime?: string;
    sessionQuestionsAttempted?: string;
  };

  const { showAds } = useAds();

  const durationInMinutes = parseInt(duration);
  const currentLevel = parseInt(level);
  const durationInSeconds = durationInMinutes * 60;

  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [userAnswer, setUserAnswer] = useState("");
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [bestQuestionsAttempted, setBestQuestionsAttempted] = useState(0);
  const [totalQuestionsAttempted, setTotalQuestionsAttempted] = useState(0);
  const [sessionQuestionsOffset, setSessionQuestionsOffset] = useState(0);
  const [correctAnswers, setCorrectAnswers] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(() => {
    const rt = remainingTime ? parseInt(remainingTime as string) : 0;
    return rt > 0 ? rt : durationInSeconds;
  });
  const [loading, setLoading] = useState(true);
  const [showNumberPad, setShowNumberPad] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isQuizActive, setIsQuizActive] = useState(false);
  const [wrongSelection, setWrongSelection] = useState<number | null>(null);
  const [maxAvailableLevels, setMaxAvailableLevels] = useState(20);
  const maxAvailableLevelsRef = useRef(20);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const questionStartTimeRef = useRef<number>(Date.now());
  const timerAnimationRef = useRef(new Animated.Value(1));
  const [timerKey, setTimerKey] = useState(0);
  const [showGameOverModal, setShowGameOverModal] = useState(false);
  const [isSessionCompleted, setIsSessionCompleted] = useState(false);
  const [pendingResultParams, setPendingResultParams] = useState<Record<string, string> | null>(null);

  const [reviveCount, setReviveCount] = useState(0);
  const [maxRevives, setMaxRevives] = useState(1);

  const inputRef = useRef<TextInput>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const backgroundTimestampRef = useRef<number | null>(null);
  const remainingTimeRef = useRef<number>(durationInSeconds);

  const scoreRef = useRef(0);
  const correctAnswersRef = useRef(0);
  const totalQuestionsAttemptedRef = useRef(0);
  const sessionQuestionsAttemptedRef = useRef<number>(0);
  const bestQuestionsAttemptedRef = useRef(0);
  const currentQuestionIndexRef = useRef(0);

  const isQuizActiveRef = useRef(false);

  const isFinishingRef = useRef(false);

  const isSwitchingRef = useRef(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const loadingRef = useRef(true);
  const isSubmittingRef = useRef(false);

  useEffect(() => { loadingRef.current = loading; }, [loading]);
  useEffect(() => { scoreRef.current = score; }, [score]);
  useEffect(() => { correctAnswersRef.current = correctAnswers; }, [correctAnswers]);
  useEffect(() => { currentQuestionIndexRef.current = currentQuestionIndex; }, [currentQuestionIndex]);


  useEffect(() => { isQuizActiveRef.current = isQuizActive; }, [isQuizActive]);
  useEffect(() => { totalQuestionsAttemptedRef.current = totalQuestionsAttempted; }, [totalQuestionsAttempted]);
  useEffect(() => { maxAvailableLevelsRef.current = maxAvailableLevels; }, [maxAvailableLevels]);
  useEffect(() => { bestQuestionsAttemptedRef.current = bestQuestionsAttempted; }, [bestQuestionsAttempted]);

  useEffect(() => {
    if (!reload) return;
    if (timerRef.current) clearInterval(timerRef.current);
    setCurrentQuestionIndex(0);
    setUserAnswer("");
    setScore(0);
    setCorrectAnswers(0);
    setReviveCount(0);
    const initTime = remainingTime ? parseInt(remainingTime) : durationInSeconds;
    setTimeRemaining(initTime);
    timerAnimationRef.current.setValue(initTime / durationInSeconds);
    setIsQuizActive(false);
    setIsProcessing(false);
    scoreRef.current = 0;
    correctAnswersRef.current = 0;
    currentQuestionIndexRef.current = 0;
    isFinishingRef.current = false;
    isQuizActiveRef.current = false;
    remainingTimeRef.current = initTime;
    const prevSessionCount = sessionQuestionsAttempted ? parseInt(sessionQuestionsAttempted) : 0;
    sessionQuestionsAttemptedRef.current = prevSessionCount;
    setSessionQuestionsOffset(prevSessionCount);

    totalQuestionsAttemptedRef.current = 0;
    setTotalQuestionsAttempted(0);
    isSubmittingRef.current = false;
    setLoading(true);
    loadQuestions();
  }, [reload]);

  const resumeTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);

    const currentTimeLeft = remainingTimeRef.current;

    if (currentTimeLeft <= 0) {
      finishSession();
      return;
    }

    setTimeRemaining(currentTimeLeft);
    timerAnimationRef.current.setValue(currentTimeLeft / durationInSeconds);
    setTimerKey((prev) => prev + 1);

    Animated.timing(timerAnimationRef.current, {
      toValue: 0,
      duration: currentTimeLeft * 1000,
      useNativeDriver: false,
    }).start();

    timerRef.current = setInterval(() => {
      setTimeRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(timerRef.current!);
          finishSession();
          return 0;
        }
        const newTime = prev - 1;
        remainingTimeRef.current = newTime;
        return newTime;
      });
    }, 1000) as unknown as NodeJS.Timeout;
  }, [durationInSeconds]);

  // Mount + cleanup
  useEffect(() => {
    (async () => {
      // Parallel — saves ~400-800ms on first load
      await Promise.all([loadMaxLevels(), loadReviveSettings()]);
      // Only load here on first mount — reload effect handles level transitions
      if (!reload) loadQuestions();
    })();

    const removeBackHandler = setupBackHandler();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      remainingTimeRef.current = 0;
      isQuizActiveRef.current = false;
      isFinishingRef.current = false;
      SoundManager.stopAllSounds().catch(console.error);
      removeBackHandler?.();
    };
  }, []);

  useFocusEffect(useCallback(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, []));

  useEffect(() => {
    if (!loading && questions.length > 0 && !isQuizActive) {
      setIsQuizActive(true);
      setTimeout(() => {
        if (reload && remainingTimeRef.current > 0) {
          // Level transition: reload effect already set remainingTimeRef.current
          // from the `remainingTime` param — just resume from there
          resumeTimer();
        } else {
          // First mount (no reload) — start fresh
          startTimer();
        }
        inputRef.current?.focus();
      }, 200);
    }
  }, [loading, questions.length, isQuizActive]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (
        appStateRef.current.match(/active/) &&
        nextAppState === "background"
      ) {
        backgroundTimestampRef.current = Date.now();
        if (isQuizActiveRef.current && timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
      } else if (
        appStateRef.current.match(/background/) &&
        nextAppState === "active"
      ) {
        const timeInBackground = backgroundTimestampRef.current
          ? Math.floor((Date.now() - backgroundTimestampRef.current) / 1000)
          : 0;

        const adjustedTime = Math.max(0, remainingTimeRef.current - timeInBackground);
        remainingTimeRef.current = adjustedTime;

        if (isQuizActiveRef.current) {
          if (adjustedTime > 0) {
            resumeTimer();
          } else {
            finishSession();
          }
        }
        backgroundTimestampRef.current = null;
      }
      appStateRef.current = nextAppState;
    };

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription?.remove();
  }, [resumeTimer]);

  useEffect(() => {
    if (!showNumberPad && isQuizActive && !isProcessing) {
      const timer = setTimeout(() => {
        isSwitchingRef.current = false;
        if (!showNumberPad) inputRef.current?.focus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [showNumberPad, isQuizActive, isProcessing]);

  const setupBackHandler = () => {
    const backAction = () => {
      handleBackPress();
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", backAction);
    return () => sub.remove();
  };

  const handleContinueWithAd = useCallback(() => {
    setShowGameOverModal(false);
    setReviveCount(prev => prev + 1);
    isFinishingRef.current = false;
    remainingTimeRef.current = 60;
    setTimeRemaining(60);
    setIsQuizActive(true);
    isQuizActiveRef.current = true;
    resumeTimer();
  }, [resumeTimer]);

  const handleBackPress = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    Alert.alert('Exit Practice', 'Do you want to resume or quit?', [
      {
        text: 'Resume',
        onPress: () => { if (!loadingRef.current) resumeTimer(); },
        style: 'cancel',
      },
      {
        text: 'Quit',
        style: 'destructive',
        onPress: () => {
          if (timerRef.current) clearInterval(timerRef.current);
          timerRef.current = null;
          remainingTimeRef.current = 0;
          setIsQuizActive(false);
          isQuizActiveRef.current = false;
          isFinishingRef.current = true;
          SoundManager.stopAllSounds().catch(console.error);
          router.replace({
            pathname: '/user/practice-time-level-selection',
            params: { topicId, topicName, topicSymbol },
          });
        }
      }
    ]);
    return true;
  };

  const loadReviveSettings = async () => {
    try {
      // Use REST API (server-cached) — adSettings is part of appConfig
      const { contentApi } = await import("../../utils/contentApi");
      const appConfig = await contentApi.getAppConfig();
      if (appConfig?.adSettings) {
        setMaxRevives(appConfig.adSettings.revivesPerSession ?? 1);
      }
    } catch (_) { }
  };

  const loadMaxLevels = async (): Promise<number> => {
    try {
      const cacheKey = "practiceLevelSettings";
      const cachedLevels = (await AsyncStorage.getItem("practiceLevelSettingsCache")) || (await AsyncStorage.getItem(cacheKey));
      const cachedTime = await AsyncStorage.getItem(cacheKey + "_time");

      if (cachedLevels && cachedTime) {
        const age = Date.now() - parseInt(cachedTime);
        // 5-minute cache TTL so admin-added levels appear promptly without waiting 24 hours
        if (age < 5 * 60 * 1000) {
          const parsed = parseInt(cachedLevels);
          if (parsed > 0) {
            setMaxAvailableLevels(parsed);
            maxAvailableLevelsRef.current = parsed;
            return parsed;
          }
        }
      }

      // Fetch level settings from REST API (zero Firebase bandwidth)
      const { contentApi } = await import("../../utils/contentApi");
      const config = await contentApi.getAppConfig();
      const data = config?.practiceLevelSettings;

      if (data) {
        const fullSettings = Object.values(data).map((s: any) => ({
          level: s.level,
          questionsPerLevel: s.questionsPerLevel || 0,
        }));
        await AsyncStorage.setItem("practiceLevelSettings_full", JSON.stringify(fullSettings)).catch(() => {});

        const enabledLevels = Object.values(data)
          .filter((setting: any) => setting.enabled !== false)
          .map((setting: any) => setting.level);

        if (enabledLevels.length > 0) {
          const maxLevel = Math.max(...enabledLevels);
          setMaxAvailableLevels(maxLevel);
          maxAvailableLevelsRef.current = maxLevel;
          await AsyncStorage.setItem(cacheKey, maxLevel.toString());
          await AsyncStorage.setItem("practiceLevelSettingsCache", maxLevel.toString());
          await AsyncStorage.setItem(cacheKey + "_time", Date.now().toString());
          return maxLevel;
        }
      }
    } catch (error) {
      console.error("Error loading max levels:", error);
    }
    return maxAvailableLevelsRef.current || 20;
  };

  // Non-blocking — fetches bestScore/stats without holding up question display
  const loadUserProgress = async (uid: string) => {
    try {
      const { data, exists } = await FB.safeGet(
        ref(database, `users/${uid}/progress/practiceProgress/${topicId}`)
      );
      if (exists && data) {
        setBestScore(data.bestScore || 0);
        setBestQuestionsAttempted(data.bestQuestionsAttempted ?? 0);
        setTotalQuestionsAttempted(data.totalQuestionsAttempted || 0);
      }
    } catch { /* non-critical — stats default to 0 until next visit */ }
  };

  const loadQuestions = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;

      const maxLevels = maxAvailableLevelsRef.current || 20;
      if (currentLevel > maxLevels) {
        Alert.alert("Completed", `All ${maxLevels} levels for this topic have been completed!`);
        router.replace({
          pathname: '/user/practice-time-level-selection',
          params: { topicId, topicName, topicSymbol },
        });
        return;
      }

      // ── Determine questionsPerLevel from cached level settings (optional override) ───────
      const levelSettingsCached = await AsyncStorage.getItem("practiceLevelSettings_full");
      let configuredQuestionsPerLevel: number | null = null;
      if (levelSettingsCached) {
        try {
          const allLevels = JSON.parse(levelSettingsCached);
          const setting = allLevels.find((s: any) => s.level === currentLevel);
          if (setting?.questionsPerLevel > 0) configuredQuestionsPerLevel = setting.questionsPerLevel;
        } catch { /* use fallback */ }
      }

      const practiceQCacheKey = `practiceQ-${topicId}-level${currentLevel}`;

      // ── L1: In-memory pool — fresh shuffle every session, zero latency ────────
      const memCached = DataManager.getPracticeQuestions(`${topicId}-level${currentLevel}`);
      if (memCached && memCached.length > 0) {
        setLoading(false);
        const finalPool = (configuredQuestionsPerLevel && configuredQuestionsPerLevel < memCached.length)
          ? shuffleArray(memCached).slice(0, configuredQuestionsPerLevel)
          : shuffleArray(memCached);
        setQuestions(finalPool);
        questionStartTimeRef.current = Date.now();
        loadUserProgress(user.uid); // background — non-blocking
        return;
      }

      setLoading(true);

      // ── L2: AsyncStorage — 7-day persistent pool cache ───────────────────────
      const cachedQ = await AsyncStorage.getItem(practiceQCacheKey);
      const cachedQTime = await AsyncStorage.getItem(`${practiceQCacheKey}-time`);
      const qCacheAge = cachedQTime ? Date.now() - parseInt(cachedQTime, 10) : Infinity;

      if (cachedQ && qCacheAge < PRACTICE_QUESTIONS_CACHE_TTL) {
        try {
          const parsed: Question[] = JSON.parse(cachedQ);
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Warm L1 with full pool, then fresh shuffle for this session
            DataManager.setPracticeQuestions(`${topicId}-level${currentLevel}`, parsed);
            const finalPool = (configuredQuestionsPerLevel && configuredQuestionsPerLevel < parsed.length)
              ? shuffleArray(parsed).slice(0, configuredQuestionsPerLevel)
              : shuffleArray(parsed);
            setQuestions(finalPool);
            questionStartTimeRef.current = Date.now();
            setLoading(false);
            loadUserProgress(user.uid); // background — non-blocking
            return;
          }
        } catch { /* fall through to Firebase */ }
      }

      // ── L3: Firebase — questions + progress fetched in parallel ──────────────
      let loadedQuestions: Question[] = [];

      try {
        // Fetch practice questions via REST API (zero Firebase bandwidth)
        const { contentApi } = await import("../../utils/contentApi");
        const [progressResult, practiceData] = await Promise.all([
          // L1: Check UserListenerService cache for practiceProgress — the progress
          // node is now streamed, so this sub-path is already in memory after first load.
          (async () => {
            try {
              const { default: UserListenerService } = await import("../../utils/UserListenerService");
              const cachedData = UserListenerService.getInstance().getLastData();
              const cachedProgress = cachedData?.practiceProgress?.[topicId];
              if (cachedProgress) {
                return { exists: true, data: cachedProgress, success: true };
              }
            } catch { /* fall through */ }
            // L2: Firebase fallback — only if listener hasn't populated yet
            return FB.safeGet(ref(database, `users/${user.uid}/progress/practiceProgress/${topicId}`));
          })(),
          contentApi.getPracticeQuestions(topicId),
        ]);

        if (progressResult.exists && progressResult.data) {
          setBestScore(progressResult.data.bestScore || 0);
          setBestQuestionsAttempted(progressResult.data.bestQuestionsAttempted ?? 0);
          setTotalQuestionsAttempted(progressResult.data.totalQuestionsAttempted || 0);
        }

        const levelData = practiceData?.[`level${currentLevel}`];
        if (levelData) {
          loadedQuestions = Object.entries(levelData)
            .map(([id, questionData]: [string, any]) => ({
              id,
              question: (questionData as any).question,
              answer: Number((questionData as any).answer),
            }));
        }
      } catch {
        // API failed — fall through to generated questions
      }

      // If no questions uploaded by admin for this level, fill with generated questions (default 20)
      if (loadedQuestions.length === 0) {
        const targetCount = configuredQuestionsPerLevel || 20;
        const seenQuestions = new Set<string>();
        let maxAttempts = 300;
        while (loadedQuestions.length < targetCount && maxAttempts > 0) {
          const generated = generateRandomQuestion(topicSymbol, currentLevel);
          if (!seenQuestions.has(generated.question)) {
            seenQuestions.add(generated.question);
            loadedQuestions.push({
              id: `gen_${loadedQuestions.length}`,
              question: generated.question,
              answer: generated.answer,
            });
          }
          maxAttempts--;
        }
      }

      // ── Set questions FIRST — never block the UI on cache writes ─────────────
      const finalQuestions = (configuredQuestionsPerLevel && configuredQuestionsPerLevel < loadedQuestions.length)
        ? shuffleArray(loadedQuestions).slice(0, configuredQuestionsPerLevel)
        : shuffleArray(loadedQuestions);
      setQuestions(finalQuestions);
      questionStartTimeRef.current = Date.now();

      // Warm L1 with full pool
      DataManager.setPracticeQuestions(`${topicId}-level${currentLevel}`, loadedQuestions);

      // Persist to AsyncStorage — fire-and-forget, storage-full must never crash the session
      const hasFirebaseQuestions = loadedQuestions.some(q => !q.id.startsWith('gen_'));
      if (hasFirebaseQuestions) {
        AsyncStorage.setItem(practiceQCacheKey, JSON.stringify(loadedQuestions)).catch(() => { });
        AsyncStorage.setItem(`${practiceQCacheKey}-time`, Date.now().toString()).catch(() => { });
      }
    } catch (error) {
      console.error("Error loading questions:", error);
      Alert.alert("Error", "Failed to load questions");
      router.replace("/user/home");
    } finally {
      setLoading(false);
    }
  };

  const generateRandomQuestion = (
    symbol: string,
    level: number
  ): { question: string; answer: number } => {
    // Proper level-based number ranges
    const levelRanges = [
      { min: 1, max: 9 }, // Level 1 — single digits
      { min: 1, max: 20 }, // Level 2
      { min: 5, max: 50 }, // Level 3
      { min: 10, max: 100 }, // Level 4
      { min: 10, max: 150 }, // Level 5
      { min: 20, max: 200 }, // Level 6
      { min: 50, max: 500 }, // Level 7
      { min: 100, max: 999 }, // Level 8+
    ];
    const { min, max } = levelRanges[Math.min(level - 1, levelRanges.length - 1)];
    const multMax = Math.min(12, Math.max(5, level * 2));

    const rand = (lo: number, hi: number) =>
      Math.floor(Math.random() * (hi - lo + 1)) + lo;

    let num1: number, num2: number, answer: number, question: string;

    switch (symbol) {
      case "+":
        num1 = rand(min, max);
        num2 = rand(min, max);
        answer = num1 + num2;
        question = `${num1} + ${num2}`;
        break;
      case "-":
        num1 = rand(min, max);
        num2 = rand(min, num1); // always non-negative result
        answer = num1 - num2;
        question = `${num1} - ${num2}`;
        break;
      case "×":
      case "*":
        num1 = rand(1, multMax);
        num2 = rand(1, multMax);
        answer = num1 * num2;
        question = `${num1} × ${num2}`;
        break;
      case "÷":
      case "/":
        num2 = rand(1, multMax);          // divisor
        answer = rand(1, multMax);        // clean quotient
        num1 = answer * num2;             // ensures exact division
        question = `${num1} ÷ ${num2}`;
        break;
      default:
        num1 = rand(min, max);
        num2 = rand(min, max);
        answer = num1 + num2;
        question = `${num1} + ${num2}`;
    }

    return { question, answer };
  };

  const startTimer = () => {
    if (timerRef.current) clearInterval(timerRef.current);

    remainingTimeRef.current = durationInSeconds;
    timerAnimationRef.current.setValue(1);
    setTimerKey((prev) => prev + 1);

    Animated.timing(timerAnimationRef.current, {
      toValue: 0,
      duration: durationInSeconds * 1000,
      useNativeDriver: false,
    }).start();

    timerRef.current = setInterval(() => {
      setTimeRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(timerRef.current!);
          finishSession();
          return 0;
        }
        const newTime = prev - 1;
        remainingTimeRef.current = newTime;
        return newTime;
      });
    }, 1000) as unknown as NodeJS.Timeout;
  };

  const handleTimeUp = useCallback(() => {
    finishSession();
  }, []);

  const handleInputChange = (text: string) => {
    if (!isQuizActive || isProcessing || isSubmittingRef.current) return;
    setUserAnswer(text);

    if (text.trim() !== "") {
      const userAnswerNum = parseInt(text.trim());
      const correctAnswer = Number(questions[currentQuestionIndex]?.answer);
      if (!isNaN(userAnswerNum) && userAnswerNum === correctAnswer) {
        isSubmittingRef.current = true;
        handleSubmit(true);
      }
    }
  };

  const handleManualSubmit = () => {
    if (!userAnswer.trim() || isProcessing || !isQuizActive) return;
    const userAnswerNum = parseInt(userAnswer.trim());
    const correctAnswer = Number(questions[currentQuestionIndex]?.answer);
    if (userAnswerNum !== correctAnswer) {
      setWrongSelection(-1);
      setTimeout(() => setWrongSelection(null), 600);
      return;
    }
    handleSubmit(true);
  };

  const handleNumberPadSelect = (selectedOption: number) => {
    if (isProcessing || !isQuizActive) return;
    const correctAnswer = questions[currentQuestionIndex]?.answer;
    const isCorrect = selectedOption === correctAnswer;

    if (isCorrect) {
      setWrongSelection(null);
      setUserAnswer(selectedOption.toString());
      setTimeout(() => {
        handleSubmit(true);
      }, 100);
    } else {
      setWrongSelection(selectedOption);
      setTimeout(() => {
        setWrongSelection(null);
      }, 500);
    }
  };

  const moveToNextQuestion = useCallback(() => {
    isSubmittingRef.current = false;
    setCurrentQuestionIndex((prev) => prev + 1);
    setUserAnswer("");
    setIsProcessing(false);
    questionStartTimeRef.current = Date.now();
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    setTimeout(() => {
      if (!showNumberPad) inputRef.current?.focus();
    }, 150);
  }, [showNumberPad]);

  const handleSubmit = async (isCorrect: boolean) => {
    if (isProcessing || !isQuizActive) return;
    setIsProcessing(true);

    let newScore = scoreRef.current;
    let newCorrectAnswers = correctAnswersRef.current;

    if (isCorrect) {
      SoundManager.playSound("rightAnswerSoundEffect").catch(console.error);
      const timeSpent = (Date.now() - questionStartTimeRef.current) / 1000;
      const basePoints = 10;
      const timeBonus = Math.max(0, Math.floor((30 - timeSpent) / 2));
      const earnedPoints = basePoints + timeBonus;

      newScore = scoreRef.current + earnedPoints;
      newCorrectAnswers = correctAnswersRef.current + 1;

      setScore(newScore);
      setCorrectAnswers(newCorrectAnswers);
      scoreRef.current = newScore;
      correctAnswersRef.current = newCorrectAnswers;

      setTimeout(() => {
        if (currentQuestionIndexRef.current < questions.length - 1) {
          moveToNextQuestion();
        } else {
          checkLevelProgression(newScore, newCorrectAnswers);
        }
      }, 200);
    } else {
      SoundManager.playSound("wrongAnswerSoundEffect").catch(console.error);
      isSubmittingRef.current = false;
      setUserAnswer("");
      setIsProcessing(false);
    }
  };

  const checkLevelProgression = async (finalScore: number, finalCorrectAnswers: number) => {
    setIsProcessing(false);

    const rawParam = params.completedLevels as string | undefined;
    let completedLevels: number[] = [];
    try {
      completedLevels = rawParam ? JSON.parse(rawParam) : [];
    } catch { completedLevels = []; }

    const maxLevels = maxAvailableLevelsRef.current || 20;
    const isLastLevel = currentLevel >= maxLevels;

    try {
      const user = auth.currentUser;
      if (!user) { finishSession(finalScore, finalCorrectAnswers); return; }

      const passPercentage = (finalCorrectAnswers / questions.length) * 100;
      const hasPassedLevel = passPercentage >= 80;

      if (hasPassedLevel) {
        const progressRef = ref(database, `users/${user.uid}/progress/practiceProgress/${topicId}`);

        // Always read current completedLevels from Firebase to avoid overwriting
        const { data: progressData } = await FB.safeGet(progressRef);
        const firebaseCompleted: number[] = Array.isArray(progressData?.completedLevels)
          ? progressData.completedLevels
          : [];

        // Merge: use Firebase as truth, add any from params that Firebase doesn't have
        const mergedSet = new Set([...firebaseCompleted, ...completedLevels]);
        mergedSet.add(currentLevel);
        completedLevels = Array.from(mergedSet).sort((a, b) => a - b);

        if (isLastLevel) {
          // All levels up to maxLevels completed! Do NOT advance to Level 21!
          await update(progressRef, {
            completedLevels,
            level: maxLevels,
          });

          // Bust AsyncStorage cache so level-selection reads fresh data
          const user_uid = user.uid;
          AsyncStorage.removeItem(`userProgress_cache_${user_uid}_${topicId}`).catch(() => {});
          AsyncStorage.removeItem(`userProgress_cacheTime_${user_uid}_${topicId}`).catch(() => {});

          // Refresh UserListenerService in-memory cache so L1 reads are fresh
          try {
            const { default: UserListenerService } = await import("../../utils/UserListenerService");
            UserListenerService.getInstance().refresh().catch(() => {});
          } catch {}

          // Stop sounds and play victory sound effect for completing all levels!
          SoundManager.stopAllSounds().catch(console.error);
          SoundManager.playSound("victorySoundEffect").catch(console.error);

          // Finish session cleanly — marks as completed!
          finishSession(finalScore, finalCorrectAnswers, true);
          return;
        }

        const nextLevel = currentLevel + 1;
        await update(progressRef, {
          completedLevels,
          level: nextLevel,
        });

        // Bust AsyncStorage cache so level-selection reads fresh data
        const user_uid = user.uid;
        AsyncStorage.removeItem(`userProgress_cache_${user_uid}_${topicId}`).catch(() => {});
        AsyncStorage.removeItem(`userProgress_cacheTime_${user_uid}_${topicId}`).catch(() => {});

        // Refresh UserListenerService in-memory cache so L1 reads are fresh
        try {
          const { default: UserListenerService } = await import("../../utils/UserListenerService");
          UserListenerService.getInstance().refresh().catch(() => {});
        } catch {}

        if (AUTO_ADVANCE_LEVELS) {
          if (timerRef.current) clearInterval(timerRef.current);
          timerRef.current = null;
          isFinishingRef.current = true;
          setIsQuizActive(false);
          isQuizActiveRef.current = false;

          SoundManager.stopAllSounds().catch(console.error);
          SoundManager.playSound("levelTransitionSound").catch(console.error);
          setTimeout(() => {
            requestAnimationFrame(() => {
              router.replace({
                pathname: '/user/practice-session',
                params: {
                  topicId, topicName, topicSymbol,
                  duration: duration.toString(),
                  level: nextLevel.toString(),
                  reload: Date.now().toString(),
                  completedLevels: JSON.stringify(completedLevels),
                  remainingTime: remainingTimeRef.current.toString(),
                  // Pass cumulative session questions count to next level
                  sessionQuestionsAttempted: (
                    sessionQuestionsAttemptedRef.current + (currentQuestionIndexRef.current + 1)
                  ).toString(),
                },
              });
            });
          }, 300);

        } else {
          finishSession(finalScore, finalCorrectAnswers);
        }
      } else {
        finishSession(finalScore, finalCorrectAnswers);
      }
    } catch (error) {
      console.error('Error checking level progression:', error);
      if (AUTO_ADVANCE_LEVELS && !isLastLevel) {
        const nextLevel = currentLevel + 1;
        isFinishingRef.current = true;
        setIsQuizActive(false);
        isQuizActiveRef.current = false;
        setTimeout(() => {
          requestAnimationFrame(() => {
            router.replace({
              pathname: '/user/practice-session',
              params: {
                topicId, topicName, topicSymbol,
                duration: duration.toString(),
                level: nextLevel.toString(),
                reload: Date.now().toString(),
                completedLevels: JSON.stringify(completedLevels),
                remainingTime: remainingTimeRef.current.toString(),
                sessionQuestionsAttempted: (
                  sessionQuestionsAttemptedRef.current + (currentQuestionIndexRef.current + 1)
                ).toString(),
              },
            });
          });
        }, 300);
      } else {
        finishSession(finalScore, finalCorrectAnswers);
      }
    }
  };

  const finishSession = async (
    overrideScore?: number,
    overrideCorrectAnswers?: number,
    isCompleted: boolean = false
  ) => {

    if (isFinishingRef.current) return;
    isFinishingRef.current = true;

    try {
      if (timerRef.current) clearInterval(timerRef.current);
      setIsQuizActive(false);
      isQuizActiveRef.current = false;

      if (isCompleted) {
        setIsSessionCompleted(true);
      }

      const user = auth.currentUser;
      if (!user) return;

      const sessionScore = overrideScore ?? scoreRef.current;
      const sessionCorrectAnswers = overrideCorrectAnswers ?? correctAnswersRef.current;
      const timeSpent = durationInSeconds - remainingTimeRef.current;
      const levelQuestionsAttempted = currentQuestionIndexRef.current + 1;
      // Total questions attempted across ALL levels in this session
      const totalSessionQuestions = sessionQuestionsAttemptedRef.current + levelQuestionsAttempted;

      const newBestScore = Math.max(sessionScore, bestScore);
      // Compare full session total vs all-time best record
      const newBestQuestionsAttempted = Math.max(totalSessionQuestions, bestQuestionsAttemptedRef.current);
      const newTotalQuestionsAttempted = totalQuestionsAttemptedRef.current + levelQuestionsAttempted;

      const resultParams = {
        topicId,
        topicName,
        topicSymbol,          // ← ADD THIS
        score: sessionScore.toString(),
        bestScore: newBestScore.toString(),
        timeSpent: timeSpent.toString(),
        correctAnswers: sessionCorrectAnswers.toString(),
        questionsAttempted: totalSessionQuestions.toString(),
        totalQuestions: questions.length.toString(),
        level: currentLevel.toString(),
        isCompleted: isCompleted ? "true" : "false",
      };


      updateUserStreak()
        .then((streakResult) => {
          if (streakResult.success && !streakResult.alreadyPlayedToday) {
            AsyncStorage.setItem("showStreakPopup", "true");
          }
        })
        .catch(console.error);

      const progressRef = ref(database, `users/${user.uid}/progress/practiceProgress/${topicId}`);
      Promise.all([
        update(progressRef, {
          level: currentLevel,
          bestScore: newBestScore,
          bestQuestionsAttempted: newBestQuestionsAttempted,
          lastScore: sessionScore,
          questionsAttempted: totalSessionQuestions,
          correctAnswers: sessionCorrectAnswers,
          timeSpent,
          completedAt: Date.now(),
          totalQuestionsAttempted: newTotalQuestionsAttempted,
        }),
        AsyncStorage.removeItem(`userProgress_cache_${user.uid}_${topicId}`),
        AsyncStorage.removeItem(`userProgress_cacheTime_${user.uid}_${topicId}`),
      ]).catch(console.error);

      setPendingResultParams(resultParams);
      setShowGameOverModal(true);

    } catch (error) {
      console.error("Error finishing session:", error);
      isFinishingRef.current = false;
      Alert.alert("Error", "Failed to save progress");
    }
  };

  const handleSwitchMode = useCallback(() => {
    if (isSwitchingRef.current) return;
    isSwitchingRef.current = true;

    if (!showNumberPad) {
      inputRef.current?.blur();
      Keyboard.dismiss();
      setTimeout(() => {
        setShowNumberPad(true);
        setUserAnswer("");
        isSwitchingRef.current = false;
      }, 300);
    } else {
      setShowNumberPad(false);
    }
  }, [showNumberPad]);

  const handleSeeScorecard = useCallback(() => {
    if (!pendingResultParams) return;
    setShowGameOverModal(false);
    setTimeout(() => {
      router.replace({
        pathname: "/user/practice-results",
        params: pendingResultParams,
      });
    }, 400);
  }, [pendingResultParams, router]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins} min ${secs} sec`;
  };

  const getTimerColor = () => {
    const percentage = timeRemaining / durationInSeconds;
    if (percentage > 0.6) return "#F97316";
    if (percentage > 0.3) return "#F59E0B";
    return "#EF4444";
  };

  const shuffledOptions = useMemo(() => {
    const currentQuestion = questions[currentQuestionIndex];
    if (!currentQuestion) return [];

    const correctAnswer = currentQuestion.answer;
    const variance = Math.max(3, Math.ceil(correctAnswer * 0.25));
    const candidates = new Set<number>([correctAnswer]);
    const offsets = [-variance, variance, -variance * 2, variance * 2, 1, -1, 2, -2];
    for (const offset of offsets) {
      const candidate = correctAnswer + offset;
      if (candidate > 0 && candidate !== correctAnswer) candidates.add(candidate);
      if (candidates.size >= 4) break;
    }
    let fill = correctAnswer + 3;
    while (candidates.size < 4) {
      if (!candidates.has(fill) && fill > 0) candidates.add(fill);
      fill++;
    }
    const options = Array.from(candidates).slice(0, 4);

    const shuffled = [...options];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    return shuffled;
  }, [currentQuestionIndex, questions]);

  // if (loading) {
  //   return (
  //     <SafeAreaView className="flex-1 bg-white">
  //       <StatusBar barStyle="dark-content" />
  //       <View className="flex-1 items-center justify-center">
  //         <Image
  //           source={require("../../assets/icons/quiz.png")}
  //           style={{ width: 50, height: 50 }}
  //           tintColor="#F97316"
  //         />
  //         <ActivityIndicator size="large" color="#F97316" style={{ marginTop: 20 }} />
  //         <Text className="text-gray-600 mt-4 font-bold text-lg">
  //           Loading questions...
  //         </Text>
  // Show loading state while questions are being fetched
  if (loading) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-600 dark:text-gray-300 mt-3">Loading questions...</Text>
      </View>
    );
  }

  const currentQuestion = questions[currentQuestionIndex];
  const progress = questions.length > 0 ? (currentQuestionIndex + 1) / questions.length : 0;

  if (!loading && !currentQuestion) return null;

  return (
    <>
      <StatusBar barStyle="light-content" backgroundColor="#1F2937" />

      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginHorizontal: 4, marginTop: 12, borderRadius: 17, height: 72 }}
      >
        <View className="px-5 flex-1 justify-center">
          <View className="flex-row justify-between items-center">
            <View className="flex-row items-center gap-2">
              <View className="bg-white/20 px-4 py-1.5 rounded-full border border-white/30">
                <Text className="text-white font-black text-sm">
                  Level {currentLevel}
                </Text>
              </View>
            </View>

            <View className="flex-row items-center gap-2">
              <View className="bg-white/20 px-3 py-1 rounded-full">
                <Text className="text-white text-sm font-black">
                  {sessionQuestionsOffset + currentQuestionIndex} Attempted
                </Text>
              </View>
              <View className="bg-yellow-500 px-3 py-1 rounded-full">
                <Text className="text-white text-sm font-black">
                  {bestQuestionsAttempted} Best
                </Text>
              </View>
            </View>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        className="flex-1 bg-white dark:bg-dark-bg"
        ref={scrollViewRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1 }}
        scrollEnabled={true}
        bounces={false}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          className="flex-1 bg-white dark:bg-dark-bg p-4"
        >
          <View className="flex-row justify-between items-center mb-2">
            <CircularProgress
              size={80}
              strokeWidth={10}
              color="#F97316"
              progress={progress}
              text={`${currentQuestionIndex + 1}/${questions.length}`}
            />

            <View className="flex-1 ml-4">
              <View className="flex-row justify-between mb-1">
                <Text className="text-primary">Time Remaining:</Text>
                <Text className="text-primary font-bold">
                  {formatTime(timeRemaining)}
                </Text>
              </View>
              <View className="bg-gray-300 dark:bg-gray-700 h-4 rounded-full overflow-hidden">
                <Animated.View
                  key={timerKey}
                  style={{
                    backgroundColor: getTimerColor(),
                    height: 16,
                    borderRadius: 8,
                    width: timerAnimationRef.current.interpolate({
                      inputRange: [0, 1],
                      outputRange: ["0%", "100%"],
                    }),
                  }}
                />
              </View>
            </View>
          </View>

          <View className="bg-surface dark:bg-dark-surface overflow-hidden rounded-2xl border border-border-warm dark:border-dark-border">
            <Text className="text-2xl font-black bg-surface-warm dark:bg-dark-elevated px-2 py-6 text-text-primary dark:text-dark-text-primary text-center">
              {currentQuestion?.question ?? ""}
            </Text>
            <View className="p-5">
              <TextInput
                ref={inputRef}
                className={`bg-custom-gray dark:bg-dark-bg p-4 py-2 rounded-xl text-xl text-center text-black dark:text-gray-50 border ${isProcessing ? 'opacity-50' : ''} ${wrongSelection === -1 ? 'border-red-500 bg-red-50 dark:bg-red-900/30' : 'border-gray-100 dark:border-dark-border'}`}
                value={userAnswer}
                onChangeText={handleInputChange}
                onSubmitEditing={handleManualSubmit}
                placeholder="Type Your Answer"
                placeholderTextColor={isDark ? "#9CA3AF" : "#555"}
                keyboardType="numeric"
                returnKeyType="done"
                editable={!showNumberPad}
                autoFocus={false}
              />
            </View>
          </View>

          <View className="items-start mb-2">
            <Text className="text-sm font-bold text-gray-900 dark:text-gray-50 mb-1 ml-1">
              Switch
            </Text>
            <TouchableOpacity
              className="bg-primary w-14 h-14 rounded-full items-center justify-center"
              onPress={handleSwitchMode}
              style={{ elevation: 4 }}
            >
              <Image
                source={require("../../assets/icons/switch.png")}
                style={{ width: 28, height: 28 }}
                tintColor="#FFFFFF"
              />
            </TouchableOpacity>
          </View>

          {showNumberPad && (
            <View className="rounded-3xl p-4 border-2 border-gray-300 dark:border-dark-border">
              <View className="flex-row flex-wrap gap-3">
                {shuffledOptions.map((option, index) => {
                  const isWrong = wrongSelection === option;
                  return (
                    <TouchableOpacity
                      key={`${currentQuestionIndex}-${index}`}
                      className={`flex-1 min-w-[45%] ${isWrong
                        ? "bg-red-200 dark:bg-red-900/40 border-red-500"
                        : "bg-light-orange dark:bg-dark-surface border-orange-500"
                        } h-20 rounded-2xl items-center justify-center border-2`}
                      onPress={() => handleNumberPadSelect(option)}
                      activeOpacity={0.7}
                      style={{ elevation: 2 }}
                      disabled={isProcessing}
                    >
                      <Text
                        className={`text-2xl font-black ${isWrong ? "text-red-900 dark:text-red-300" : "text-gray-800 dark:text-gray-50"
                          }`}
                      >
                        {option}
                      </Text>
                      {isWrong && (
                        <Text className="text-red-600 dark:text-red-400 text-xs mt-1">✗ Try again</Text>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </ScrollView>

      <GameOverAdPopup
        visible={showGameOverModal}
        onContinueWithAd={handleContinueWithAd}
        onSeeScorecard={handleSeeScorecard}
        canRevive={false}
        hideRevive={true}
        hideScore={false}
        score={parseInt(pendingResultParams?.score ?? '0')}
        title={isSessionCompleted ? "All Levels Completed! 🎉" : "Game Over!"}
        subtitle={isSessionCompleted ? "Congratulations! You have completed all levels for this topic!" : "What would you like to do?"}
        icon={isSessionCompleted ? "trophy" : "gamepad"}
        iconColor={isSessionCompleted ? "#F59E0B" : "#FF5A1F"}
      />
    </>
  );
}
