import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { get, increment, ref, update } from "firebase/database";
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
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Circle } from "react-native-svg";
import GameOverAdPopup from "../../components/gameOverAdPopup";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { adService } from "../../utils/adService";
import { updateUserStreak } from "../../utils/streakManager";
import { useAds } from "../../utils/adContext";
import { DataManager } from "../../utils/DataManager";
import { getQuizzesByLevel } from "../../utils/QuizCacheService";
import { useTheme } from "../../contexts/ThemeContext";
import { useGuestMode, GUEST_QUIZ_LIMIT } from "../../utils/GuestModeContext";
import RegistrationPromptModal from "../../components/RegistrationPromptModal";
import { markUserPlayedMode } from "../../utils/uniquePlayerTracker";
import UserListenerService from "../../utils/UserListenerService";

// ##################################################################################
// CONFIGURATION & CONSTANTS
// ##################################################################################

const QUIZ_TIME_LIMIT = 15;

// ##################################################################################
// INTERFACES
// ##################################################################################

interface Question {
  id: string;
  questionText: string;
  correctAnswer: string;
  explanation?: string;
  point: number;
  timeLimit: number;
}

// ##################################################################################
// UTILITY FUNCTIONS
// ##################################################################################

const shuffleArray = <T,>(array: T[]): T[] => {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
};

// ##################################################################################
// CIRCULAR PROGRESS COMPONENT
// ##################################################################################

const CircularProgress = React.memo(
  ({
    size,
    progress,
    strokeWidth,
    color,
    text,
    isDark,
  }: {
    size: number;
    progress: number;
    strokeWidth: number;
    color: string;
    text?: string;
    isDark?: boolean;
  }) => {
    const radius = (size - strokeWidth) / 2;
    const circumference = radius * 2 * Math.PI;
    const strokeDashoffset = circumference * (1 - progress);

    return (
      <View style={{ position: "relative", width: size, height: size }}>
        <Svg width={size} height={size}>
          <Circle
            stroke={isDark ? "#374151" : "#e0e0e0"}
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
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Text
              style={{ fontWeight: "bold", fontSize: 14 }}
              className="text-primary"
            >
              {text}
            </Text>
          </View>
        )}
      </View>
    );
  }
);

// ##################################################################################
// QUESTION POOL + VARIETY HELPERS
// ##################################################################################

// v2 keys: old caches used non-unique IDs ("quiz-0", "quiz-1"...), so they are ignored.
const QUIZ_POOL_PREFIX = "quiz-pool-v2-";
const QUIZ_HISTORY_PREFIX = "quiz-history-v2-";
const QUIZ_HISTORY_MAX = 1000;

// Builds a level's question pool with unique ids, which the anti-repeat history needs.
const buildPoolFromQuizzes = (
  quizzes: any[],
  level: number
): { pool: Question[]; maxDisplay: number } => {
  let maxDisplay = 0;
  const pool: Question[] = [];
  const seenText = new Set<string>();
  quizzes.forEach((quiz: any, quizIdx: number) => {
    const raw = quiz?.questions;
    const list: any[] = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
    if (list.length === 0) return;
    if (quiz.maxDisplayQuestions) {
      maxDisplay = Math.max(maxDisplay, parseInt(quiz.maxDisplayQuestions) || 0);
    }
    const quizKey = quiz.id || `q${quizIdx}`;
    list.forEach((q: any, idx: number) => {
      if (!q || !q.questionText) return;
      // Skip exact duplicate questions across quizzes of the same level
      const textKey = String(q.questionText).replace(/\s+/g, "").toLowerCase();
      if (seenText.has(textKey)) return;
      seenText.add(textKey);
      pool.push({
        id: q.id || `${quizKey}-${idx}`,
        questionText: q.questionText,
        correctAnswer: q.correctAnswer?.toString() ?? "",
        explanation: q.explanation || "",
        point: level,
        timeLimit: QUIZ_TIME_LIMIT,
      });
    });
  });
  return { pool, maxDisplay: Math.max(1, maxDisplay || 5) };
};

// Rough "type" of a question, used to mix different kinds in one game.
const getQuestionType = (text: string): string => {
  const t = String(text || "");
  if (/[×*xX]\s*\d/.test(t) && /\d\s*[×*xX]/.test(t)) return "mul";
  if (/[÷/]/.test(t)) return "div";
  if (/%|percent/i.test(t)) return "percent";
  if (/√|\^|²|³|square|cube|root/i.test(t)) return "power";
  if (/\+/.test(t)) return "add";
  if (/\d\s*-\s*\d/.test(t)) return "sub";
  return "other";
};

// Picks unseen questions first (mixed by type), then the ones seen longest ago.
const pickVariedQuestions = (
  pool: Question[],
  count: number,
  history: string[]
): Question[] => {
  const lastSeenAt = new Map<string, number>();
  history.forEach((id, i) => lastSeenAt.set(id, i));

  const fresh = shuffleArray(pool.filter((q) => !lastSeenAt.has(q.id)));
  const seen = shuffleArray(pool.filter((q) => lastSeenAt.has(q.id)))
    .sort((a, b) => (lastSeenAt.get(a.id)! - lastSeenAt.get(b.id)!));

  // Round-robin across types so one kind of question can't dominate
  const buckets = new Map<string, Question[]>();
  fresh.forEach((q) => {
    const type = getQuestionType(q.questionText);
    if (!buckets.has(type)) buckets.set(type, []);
    buckets.get(type)!.push(q);
  });
  const bucketList = shuffleArray(Array.from(buckets.values()));
  const selected: Question[] = [];
  let added = true;
  while (selected.length < count && added) {
    added = false;
    for (const bucket of bucketList) {
      if (selected.length >= count) break;
      const q = bucket.shift();
      if (q) { selected.push(q); added = true; }
    }
  }

  for (const q of seen) {
    if (selected.length >= count) break;
    selected.push(q);
  }

  return shuffleArray(selected);
};

// Moves the shown questions to the end of the history (most recent) and caps its size.
const updateHistory = (history: string[], shown: Question[]): string[] => {
  const shownIds = new Set(shown.map((q) => q.id));
  const next = history.filter((id) => !shownIds.has(id)).concat(shown.map((q) => q.id));
  return next.slice(-QUIZ_HISTORY_MAX);
};

const extractPoolFromCachedQuizzes = async (
  level: number
): Promise<{ pool: any[]; maxDisplay: number } | null> => {
  try {
    const raw = await AsyncStorage.getItem("cachedQuizzes");
    if (!raw) return null;
    const allQuizzes = JSON.parse(raw);
    let maxDisplay = 5;
    const pool: any[] = [];
    Object.entries(allQuizzes).forEach(([key, quiz]: [string, any]) => {
      if (Number(quiz?.level) !== level || !Array.isArray(quiz.questions)) return;
      if (quiz.maxDisplayQuestions) maxDisplay = Math.max(maxDisplay, parseInt(quiz.maxDisplayQuestions) || 1);
      quiz.questions.forEach((q: any, idx: number) => {
        pool.push({
          id: q.id || `${key}-${idx}`,
          questionText: q.questionText,
          correctAnswer: q.correctAnswer?.toString() ?? "",
          explanation: q.explanation || "",
          point: level,
          timeLimit: QUIZ_TIME_LIMIT,
        });
      });
    });
    return pool.length > 0 ? { pool, maxDisplay } : null;
  } catch {
    return null;
  }
};

// ##################################################################################
// MAIN QUIZ SCREEN COMPONENT
// ##################################################################################

export default function QuizScreen() {
  const params = useLocalSearchParams();
  const { level, isSelectedLevel } = params;
  const currentLevel = Number(level) || 1;
  const { showAds } = useAds();
  const { isDark } = useTheme();
  const { isGuest, guestQuizCount, showRegistrationPrompt } = useGuestMode();
  const [guestLimitModalVisible, setGuestLimitModalVisible] = useState(false);

  // ================================================================================
  // STATE: CORE QUIZ DATA
  // ================================================================================

  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [userAnswer, setUserAnswer] = useState("");
  const [quizScore, setQuizScore] = useState(0);
  const [correctAnswers, setCorrectAnswers] = useState(0);
  const [timeLeft, setTimeLeft] = useState(QUIZ_TIME_LIMIT);
  const [maxDisplayQuestions, setMaxDisplayQuestions] = useState(5);

  // ================================================================================
  // STATE: UI FLAGS
  // ================================================================================

  const [showExplanation, setShowExplanation] = useState(false);
  const [isAnswerWrong, setIsAnswerWrong] = useState(false);
  const [isTimeOut, setIsTimeOut] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isQuizActive, setIsQuizActive] = useState(false);
  const [networkError, setNetworkError] = useState(false);
  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const [showNumberPad, setShowNumberPad] = useState(false);
  const [wrongSelection, setWrongSelection] = useState<number | null>(null);

  // ================================================================================
  // STATE: USER DATA
  // ================================================================================

  const [username, setUsername] = useState("");
  const [avatar, setAvatar] = useState(0);
  const [fullname, setFullname] = useState("");
  const [currentHighScore, setCurrentHighScore] = useState(0);

  // ================================================================================
  // STATE: GAME SESSION DATA
  // ================================================================================

  const [accumulatedScore, setAccumulatedScore] = useState(0);
  const [gameStartTime, setGameStartTime] = useState<number>(0);
  const [totalGameTimeMs, setTotalGameTimeMs] = useState<number>(0);

  // ================================================================================
  // STATE: GAME OVER AD POPUP
  // ================================================================================

  const [showGameOverPopup, setShowGameOverPopup] = useState(false);
  const [reviveCount, setReviveCount] = useState(0);
  const [maxRevives, setMaxRevives] = useState(1);

  // ================================================================================
  // REFS
  // ================================================================================

  const timerRef = useRef<number | null>(null);
  const inputRef = useRef<TextInput>(null);
  const isMountedRef = useRef(true);
  const gameStartTimeRef = useRef<number>(0);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const backgroundTimestampRef = useRef<number | null>(null);
  const remainingTimeRef = useRef<number>(QUIZ_TIME_LIMIT);
  const scrollViewRef = useRef<ScrollView>(null);
  const isSwitchingRef = useRef(false);

  // ================================================================================
  // REFS: TIMER ANIMATION
  // ================================================================================

  const timerAnimationRef = useRef(new Animated.Value(1));
  const [timerKey, setTimerKey] = useState(0);

  // ##################################################################################
  // UTILITY FUNCTIONS: QUIZ MANAGEMENT
  // ##################################################################################

  const cleanupQuiz = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    timerAnimationRef.current.stopAnimation(); // ← correct instance
    SoundManager.stopAllSounds();
  }, []);

  const resetQuizState = useCallback(() => {
    cleanupQuiz();
    setCurrentQuestionIndex(0);
    setUserAnswer("");
    setQuizScore(0);
    setCorrectAnswers(0);
    setShowExplanation(false);
    setIsAnswerWrong(false);
    setIsTimeOut(false);
    setTimeLeft(QUIZ_TIME_LIMIT);
    setIsProcessing(false);
    setIsQuizActive(false);
    setNetworkError(false);
    setReviveCount(0);
    setShowGameOverPopup(false);
    setShowNumberPad(false);
    setWrongSelection(null);
    inputRef.current?.clear();
    if (params.isSelectedLevel === "true") {
      setAccumulatedScore(0);
    }
    setTimerKey((k) => k + 1);
    backgroundTimestampRef.current = null;
    remainingTimeRef.current = QUIZ_TIME_LIMIT;
    isSwitchingRef.current = false;
  }, [cleanupQuiz, params.isSelectedLevel]);

  const processHighScore = (value: any): number => {
    if (value === null || value === undefined || isNaN(Number(value))) return 0;
    const numValue = Number(value);
    if (numValue < 0) return 0;
    return numValue % 1 !== 0 ? Math.round(numValue * 10) / 10 : numValue;
  };

  // ##################################################################################
  // DATA LOADING FUNCTIONS
  // ##################################################################################

  const loadUserData = useCallback(async () => {
    try {
      const userId = auth.currentUser?.uid;
      if (!userId) {
        console.error("No authenticated user");
        return;
      }

      markUserPlayedMode("quiz", userId);

      // L1: AsyncStorage cache — fast, zero network
      const cachedData = await AsyncStorage.getItem("userData");
      if (cachedData) {
        const data = JSON.parse(cachedData);
        setUsername(data.username || "player");
        setFullname(data.fullName || "Player");
        setAvatar(data.avatar || 0);
        setCurrentHighScore(processHighScore(data.highScore));
      }

      if (params.isSelectedLevel !== "true") return;

      // L2: UserListenerService in-memory cache — covers profile + stats, zero reads
      // The listener is always active while the user is logged in, so by the time
      // they reach quiz-screen it will have data. Avoids the old 2-read Firebase fetch.
      const listenerData = UserListenerService.getInstance().getLastData();
      if (listenerData && Object.keys(listenerData).length > 0) {
        setUsername(listenerData.username || "player");
        setFullname(listenerData.fullName || "Player");
        setAvatar(listenerData.avatar || 0);
        const processedHighScore = processHighScore(listenerData.highScore);
        setCurrentHighScore(processedHighScore);

        const userDataToCache = {
          username: listenerData.username || "player",
          fullName: listenerData.fullName || "Player",
          avatar: listenerData.avatar || 0,
          referrals: listenerData.referrals || 0,
          totalPoints: listenerData.totalPoints || 0,
          highScore: processedHighScore,
          streak: listenerData.streak || 0,
          currentLevel: listenerData.currentLevel || 1,
          highestCompletedLevelCompleted: listenerData.highestCompletedLevelCompleted || 0,
          completedLevels: listenerData.completedLevels || {},
        };
        await AsyncStorage.setItem("userData", JSON.stringify(userDataToCache));
        return;
      }

      // L3: UserListenerService on-demand fetch (cached centrally, zero duplicate reads)
      const userData = (await UserListenerService.getInstance().getData(userId)) || {};

      if (Object.keys(userData).length > 0) {
        setUsername(userData.username || "player");
        setFullname(userData.fullName || "Player");
        setAvatar(userData.avatar || 0);

        const processedHighScore = processHighScore(userData.highScore);
        setCurrentHighScore(processedHighScore);

        const userDataToCache = {
          username: userData.username || "player",
          fullName: userData.fullName || "Player",
          avatar: userData.avatar || 0,
          referrals: userData.referrals || 0,
          totalPoints: userData.totalPoints || 0,
          highScore: processedHighScore,
          streak: userData.streak || 0,
          currentLevel: userData.currentLevel || 1,
          highestCompletedLevelCompleted: userData.highestCompletedLevelCompleted || 0,
          completedLevels: userData.completedLevels || {},
        };
        await AsyncStorage.setItem("userData", JSON.stringify(userDataToCache));
      }
    } catch (error) {
      console.error("Error loading user data:", error);
      const cachedData = await AsyncStorage.getItem("userData");
      if (cachedData) {
        const data = JSON.parse(cachedData);
        setCurrentHighScore(processHighScore(data.highScore));
      }
    }
  }, [params.isSelectedLevel]);

  const QUIZ_LEVEL_CACHE_TTL = 12 * 60 * 60 * 1000; // 12 hours — admin changes reach users same day

  const loadQuestions = useCallback(async () => {
    try {
      setNetworkError(false);

      // Questions already seen on this level, oldest first.
      const historyKey = `${QUIZ_HISTORY_PREFIX}${currentLevel}`;
      const historyRaw = await AsyncStorage.getItem(historyKey).catch(() => null);
      let history: string[] = [];
      try { history = historyRaw ? JSON.parse(historyRaw) : []; } catch { history = []; }

      const pickFresh = (pool: Question[], maxDisplay: number): Question[] =>
        pickVariedQuestions(pool, maxDisplay, history);

      // Persists shown IDs for next session (fire-and-forget, never blocks).
      const saveRecent = (selected: Question[]) => {
        AsyncStorage.setItem(historyKey, JSON.stringify(updateHistory(history, selected)))
          .catch(() => { });
      };

      // ── L1: In-memory pool ───────────────────────────────────────────────────
      const memPool = DataManager.getQuizQuestions(currentLevel);
      if (memPool && memPool.length > 0) {
        const maxDisplay = DataManager.getQuizMaxDisplay(currentLevel);
        const selected = pickFresh(memPool, maxDisplay);
        setQuestions(selected);
        setMaxDisplayQuestions(selected.length);
        saveRecent(selected);
        setLoading(false);
        return;
      }

      setLoading(true);

      // ── L2: AsyncStorage pool cache ──────────────────────────────────────────
      const poolKey = `${QUIZ_POOL_PREFIX}${currentLevel}`;
      const poolRaw = await AsyncStorage.getItem(poolKey);
      const poolTimeRaw = await AsyncStorage.getItem(`${poolKey}-time`);
      const poolAge = poolTimeRaw ? Date.now() - parseInt(poolTimeRaw, 10) : Infinity;

      if (poolRaw && poolAge < QUIZ_LEVEL_CACHE_TTL) {
        const payload = JSON.parse(poolRaw) as { pool: Question[]; maxDisplay: number };
        if (Array.isArray(payload.pool) && payload.pool.length > 0) {
          DataManager.setQuizQuestions(currentLevel, payload.pool);
          DataManager.setQuizMaxDisplay(currentLevel, payload.maxDisplay);
          const selected = pickFresh(payload.pool, payload.maxDisplay);
          setQuestions(selected);
          setMaxDisplayQuestions(selected.length);
          saveRecent(selected);
          setLoading(false);
          return;
        }
      }

      // ── L2.5: home's cachedQuizzes — safety net if level-select was skipped ──
      const fromCache = await extractPoolFromCachedQuizzes(currentLevel);
      if (fromCache) {
        const { pool, maxDisplay } = fromCache;
        DataManager.setQuizQuestions(currentLevel, pool);
        DataManager.setQuizMaxDisplay(currentLevel, maxDisplay);
        AsyncStorage.setItem(poolKey, JSON.stringify({ pool, maxDisplay })).catch(() => { });
        AsyncStorage.setItem(`${poolKey}-time`, Date.now().toString()).catch(() => { });
        const selected = pickFresh(pool, maxDisplay);
        setQuestions(selected);
        setMaxDisplayQuestions(selected.length);
        saveRecent(selected);
        setLoading(false);
        return;
      }

      // ── L3: Firebase (per-level fetch via QuizCacheService) ──────────────────
      const quizzesByLevel = await getQuizzesByLevel(currentLevel);
      if (!quizzesByLevel || quizzesByLevel.length === 0) {
        // No questions found for this level — don't crash, show friendly error
        setNetworkError(true);
        setLoading(false);
        Alert.alert(
          "No Questions",
          `No questions found for Level ${currentLevel}. Please try another level.`,
          [
            { text: "Go Back", onPress: () => router.back() },
          ]
        );
        return;
      }

      const { pool: levelQuizzes, maxDisplay } = buildPoolFromQuizzes(quizzesByLevel, currentLevel);

      if (levelQuizzes.length === 0) {
        setNetworkError(true);
        setLoading(false);
        Alert.alert(
          "No Questions",
          `No questions found for Level ${currentLevel}. Please try another level.`,
          [
            { text: "Go Back", onPress: () => router.back() },
          ]
        );
        return;
      }

      DataManager.setQuizQuestions(currentLevel, levelQuizzes);
      DataManager.setQuizMaxDisplay(currentLevel, maxDisplay);
      const payload = { pool: levelQuizzes, maxDisplay };
      await AsyncStorage.setItem(poolKey, JSON.stringify(payload));
      await AsyncStorage.setItem(`${poolKey}-time`, Date.now().toString());
      const selected = pickFresh(levelQuizzes, maxDisplay);
      setQuestions(selected);
      setMaxDisplayQuestions(selected.length);
      saveRecent(selected);
      setLoading(false);
    } catch (error) {
      console.error("Failed to load questions:", error);
      setNetworkError(true);
      setLoading(false);
      Alert.alert("Error", "Failed to load questions. Please try again.", [
        { text: "Retry", onPress: loadQuestions },
        { text: "Back", onPress: () => router.back() },
      ]);
    }
  }, [currentLevel, params.isSelectedLevel]);

  const preloadNextLevel = useCallback(async () => {
    const nextLevel = currentLevel + 1;
    const nextPoolKey = `${QUIZ_POOL_PREFIX}${nextLevel}`;
    try {
      // L1: in-memory
      const memPool = DataManager.getQuizQuestions(nextLevel);
      if (memPool && memPool.length > 0) return;

      // L2: AsyncStorage pool cache (only if still fresh)
      const poolRaw = await AsyncStorage.getItem(nextPoolKey);
      const poolTimeRaw = await AsyncStorage.getItem(`${nextPoolKey}-time`);
      const poolAge = poolTimeRaw ? Date.now() - parseInt(poolTimeRaw, 10) : Infinity;
      if (poolRaw && poolAge < QUIZ_LEVEL_CACHE_TTL) {
        const payload = JSON.parse(poolRaw) as { pool: Question[]; maxDisplay: number };
        if (Array.isArray(payload.pool) && payload.pool.length > 0) {
          DataManager.setQuizQuestions(nextLevel, payload.pool);
          DataManager.setQuizMaxDisplay(nextLevel, payload.maxDisplay);
          return;
        }
      }

      // L2.5: cachedQuizzes — always try this BEFORE Firebase
      const fromCache = await extractPoolFromCachedQuizzes(nextLevel);
      if (fromCache) {
        const { pool, maxDisplay } = fromCache;
        DataManager.setQuizQuestions(nextLevel, pool);
        DataManager.setQuizMaxDisplay(nextLevel, maxDisplay);
        AsyncStorage.setItem(nextPoolKey, JSON.stringify({ pool, maxDisplay })).catch(() => { });
        AsyncStorage.setItem(`${nextPoolKey}-time`, Date.now().toString()).catch(() => { });
        return; // ← was missing! fell through to Firebase unnecessarily
      }

      // L3: Firebase (per-level fetch via QuizCacheService) — only if all caches cold
      const quizzesByLevel = await getQuizzesByLevel(nextLevel);
      if (!quizzesByLevel || quizzesByLevel.length === 0) return;

      const { pool: levelQuizzes, maxDisplay } = buildPoolFromQuizzes(quizzesByLevel, nextLevel);
      if (levelQuizzes.length > 0) {
        DataManager.setQuizQuestions(nextLevel, levelQuizzes);
        DataManager.setQuizMaxDisplay(nextLevel, maxDisplay);
        const payload = { pool: levelQuizzes, maxDisplay };
        await AsyncStorage.setItem(nextPoolKey, JSON.stringify(payload));
        await AsyncStorage.setItem(`${nextPoolKey}-time`, Date.now().toString());
      }
    } catch (_) { }
  }, [currentLevel]);

  // ##################################################################################
  // TIMER MANAGEMENT
  // ##################################################################################

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    timerAnimationRef.current.stopAnimation(); // ← correct instance
  }, []);

  const handleTimeUp = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    timerAnimationRef.current.stopAnimation();
    setTimeLeft(0);
    setIsTimeOut(true);
    setIsAnswerWrong(true);
    setShowExplanation(true);
    setIsQuizActive(false);
    setIsProcessing(false);

    if (!isScreenFocused) return;

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    SoundManager.playSound("wrongAnswerSoundEffect");
  }, [timerAnimationRef, isScreenFocused]);

  const startTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setTimeLeft(QUIZ_TIME_LIMIT);
    remainingTimeRef.current = QUIZ_TIME_LIMIT;

    timerAnimationRef.current = new Animated.Value(1);
    setTimerKey((k) => k + 1);

    Animated.timing(timerAnimationRef.current, {
      toValue: 0,
      duration: QUIZ_TIME_LIMIT * 1000,
      useNativeDriver: false,
    }).start();

    timerRef.current = setInterval(() => {
      if (!timerRef.current) return;
      const newTime = remainingTimeRef.current - 1;
      remainingTimeRef.current = newTime;
      if (newTime <= 0) {
        clearInterval(timerRef.current);
        timerRef.current = null;
        handleTimeUp();
        return;
      }
      setTimeLeft(newTime);
    }, 1000) as unknown as number;
  }, [handleTimeUp]);

  const resumeTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const currentTimeLeft = remainingTimeRef.current;
    if (currentTimeLeft <= 0) {
      handleTimeUp();
      return;
    }

    setTimeLeft(currentTimeLeft);
    timerAnimationRef.current = new Animated.Value(
      currentTimeLeft / QUIZ_TIME_LIMIT
    );
    setTimerKey((k) => k + 1);

    Animated.timing(timerAnimationRef.current, {
      toValue: 0,
      duration: currentTimeLeft * 1000,
      useNativeDriver: false,
    }).start();

    timerRef.current = setInterval(() => {
      if (!timerRef.current) return;
      const newTime = remainingTimeRef.current - 1;
      remainingTimeRef.current = newTime;
      if (newTime <= 0) {
        clearInterval(timerRef.current);
        timerRef.current = null;
        handleTimeUp();
        return;
      }
      setTimeLeft(newTime);
    }, 1000) as unknown as number;
  }, [handleTimeUp]);

  // ##################################################################################
  // GAME END & LEVEL COMPLETION
  // ##################################################################################

  const handleGameEnd = useCallback(
    async (
      finalScore?: number,
      finalCorrectAnswers?: number,
      isGameComplete = false,
      // Completed levels are already added to totalPoints in handleLevelComplete,
      // so the results screen must only add the points of an unfinished level.
      unsavedPoints = isGameComplete ? 0 : quizScore
    ) => {
      setIsQuizActive(false);
      cleanupQuiz();
      markUserPlayedMode("quiz");

      const totalScore = finalScore ?? accumulatedScore + quizScore;
      const totalCorrect = finalCorrectAnswers ?? correctAnswers;
      const startTime = gameStartTimeRef.current || gameStartTime;
      const gameEndTime = Date.now();
      let calculatedTimeMs = 0;

      if (startTime && startTime > 0) {
        const rawTimeMs = gameEndTime - startTime;
        const maxReasonableTime = 2 * 60 * 60 * 1000;
        const minReasonableTime = 1000;
        if (rawTimeMs >= minReasonableTime && rawTimeMs <= maxReasonableTime) {
          calculatedTimeMs = rawTimeMs;
        }
      }

      setTotalGameTimeMs(calculatedTimeMs);

      const userId = auth.currentUser?.uid;
      let actualCurrentHighScore = currentHighScore;

      if (userId) {
        try {
          const cachedData = await AsyncStorage.getItem("userData");
          if (cachedData) {
            const userData = JSON.parse(cachedData);
            actualCurrentHighScore = processHighScore(userData.highScore);
            setCurrentHighScore(actualCurrentHighScore);
          }
        } catch (error) {
          console.error("Error fetching current high score:", error);
        }
      }

      const isNewHighScore = totalScore > actualCurrentHighScore;
      const finalHighScore = Math.max(totalScore, actualCurrentHighScore);

      if (isNewHighScore && userId) {
        try {
          const userStatsRef = ref(database, `users/${userId}/stats`);
          await update(userStatsRef, {
            highScore: totalScore,
            highScoreTime: calculatedTimeMs,
          });

          // Update denormalized leaderboard entry
          const leaderboardRef = ref(database, `leaderboard/${userId}`);
          update(leaderboardRef, {
            username: username || "Unknown",
            fullName: fullname || "Unknown",
            highScore: totalScore,
            highScoreTime: calculatedTimeMs,
          }).catch(() => {}); // Fire and forget

          const cachedData = await AsyncStorage.getItem("userData");
          if (cachedData) {
            const data = JSON.parse(cachedData);
            data.highScore = totalScore;
            data.highScoreTime = calculatedTimeMs;
            await AsyncStorage.setItem("userData", JSON.stringify(data));
          }

          // Optimistically update local cache — 0 Firebase re-reads!
          UserListenerService.getInstance().updateStatsLocally({
            highScore: totalScore,
            highScoreTime: calculatedTimeMs,
          });
        } catch (error) {
          console.error("Error updating highScore:", error);
        }
      }

      router.replace({
        pathname: "/user/results",
        params: {
          quizScore: totalScore.toString(),
          unsavedPoints: unsavedPoints.toString(),
          correctAnswers: totalCorrect.toString(),
          totalQuestions: questions.length.toString(),
          currentLevel: currentLevel.toString(),
          username: username || "player",
          fullname: fullname || "Player",
          avatar: avatar.toString(),
          isPassed: (
            isGameComplete && totalCorrect === questions.length
          ).toString(),
          isGameComplete: isGameComplete.toString(),
          totalGameTime: calculatedTimeMs.toString(),
          isNewHighScore: isNewHighScore.toString(),
          highScore: finalHighScore.toString(),
        },
      });
    },
    [
      accumulatedScore,
      quizScore,
      correctAnswers,
      gameStartTime,
      currentHighScore,
      questions.length,
      currentLevel,
      username,
      fullname,
      avatar,
      cleanupQuiz,
    ]
  );

  const handleLevelComplete = useCallback(
    async (levelScore: number, levelCorrectAnswers: number) => {
      let pointsSaved = false;
      try {
        const userId = auth.currentUser?.uid;
        if (!userId) {
          handleGameEnd();
          return;
        }

        // Guests cannot advance beyond level 2 — send to results without level increment
        if (isGuest && currentLevel >= 2) {
          const newAccumulatedScore = accumulatedScore + levelScore;
          // Persist guest progress for migration on registration
          const _existingCompleted = await AsyncStorage.getItem('guestCompletedLevels').catch(() => null);
          const _guestCompleted = _existingCompleted ? JSON.parse(_existingCompleted) : {};
          _guestCompleted[currentLevel.toString()] = true;
          AsyncStorage.setItem('guestCompletedLevels', JSON.stringify(_guestCompleted)).catch(() => {});
          AsyncStorage.setItem('guestCurrentLevel', (currentLevel + 1).toString()).catch(() => {});
          AsyncStorage.setItem('guestTotalPoints', (accumulatedScore + levelScore).toString()).catch(() => {});
          handleGameEnd(levelScore, levelCorrectAnswers, true);
          showRegistrationPrompt("Register to unlock all 64 levels");
          return;
        }

        // Guest Level 1 → Level 2: advance without Firebase writes
        if (isGuest) {
          const newAccumulatedScore = accumulatedScore + levelScore;
          // Always persist guest progress when a level is completed, regardless of perfect score.
          // This ensures returning to Level Select after quitting Level 2 still shows Level 1 as completed.
          const _existingCompleted2 = await AsyncStorage.getItem('guestCompletedLevels').catch(() => null);
          const _guestCompleted2 = _existingCompleted2 ? JSON.parse(_existingCompleted2) : {};
          _guestCompleted2[currentLevel.toString()] = true;
          await AsyncStorage.setItem('guestCompletedLevels', JSON.stringify(_guestCompleted2));
          await AsyncStorage.setItem('guestCurrentLevel', (currentLevel + 1).toString());
          await AsyncStorage.setItem('guestTotalPoints', newAccumulatedScore.toString());
          if (levelCorrectAnswers === questions.length) {
            SoundManager.stopAllSounds();
            SoundManager.playSound("levelTransitionSound").catch(console.error);
            await preloadNextLevel();
            setTimeout(() => {
              router.replace({
                pathname: "/user/quiz-screen",
                params: {
                  level: (currentLevel + 1).toString(),
                  isSelectedLevel: "false",
                  accumulatedScore: newAccumulatedScore.toString(),
                  gameStartTime: gameStartTimeRef.current.toString(),
                  reload: Date.now().toString(),
                },
              });
            }, 300);
          } else {
            handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
          }
          return;
        }

        const userRef = ref(database, `users/${userId}/stats`);

        // Fire and forget — don't block level transition
        updateUserStreak().then((streakResult) => {
          if (streakResult && !streakResult.alreadyPlayedToday) {
            AsyncStorage.setItem("showStreakPopup", "true");
          }
        }).catch(console.error);

        const nextLevel = currentLevel + 1;

        // Use cached UserListenerService data or local storage — zero Firebase network read on level completion
        const cachedUserData = UserListenerService.getInstance().getLastData();
        const currentTotalPoints = (typeof cachedUserData?.totalPoints === "number")
          ? cachedUserData.totalPoints
          : (Number(await AsyncStorage.getItem("totalPoints")) || 0);
        const newTotalPoints = currentTotalPoints + levelScore;

        const currentKnownLevel = (typeof cachedUserData?.currentLevel === "number")
          ? cachedUserData.currentLevel
          : (Number(await AsyncStorage.getItem("currentLevel")) || 1);

        // Await preload to guarantee DataManager is populated before checking.
        // Eliminates the race between fire-and-forget preload and fast answer submission.
        await preloadNextLevel();
        const nextPool = DataManager.getQuizQuestions(nextLevel);
        const nextLevelExists = !!(nextPool && nextPool.length > 0);

        // ATOMIC SERVER INCREMENT: 0 Firebase reads! No read-before-write race condition
        const statsUpdates: any = {
          totalPoints: increment(levelScore),
          lastPlayedLevel: currentLevel,
          lastPlayedDate: Date.now(),
        };

        if (currentLevel >= currentKnownLevel) {
          statsUpdates.currentLevel = nextLevelExists ? nextLevel : currentLevel;
        }

        // Write stats and progress in parallel
        const progressRef = ref(database, `users/${userId}/progress`);
        await Promise.all([
          update(userRef, statsUpdates).then(() => {
            pointsSaved = true;
          }),
          update(progressRef, { [`completedLevels/${currentLevel}`]: true }),
        ]);
        // Optimistically update local cache — 0 Firebase re-reads!
        UserListenerService.getInstance().updateStatsLocally({
          totalPoints: newTotalPoints,
          currentLevel: statsUpdates.currentLevel || currentLevel,
          completedLevels: { [currentLevel]: true },
        });
        await AsyncStorage.setItem("totalPoints", newTotalPoints.toString());
        if (statsUpdates.currentLevel) {
          await AsyncStorage.setItem(
            "currentLevel",
            statsUpdates.currentLevel.toString()
          );
        }

        const newAccumulatedScore = accumulatedScore + levelScore;

        if (levelCorrectAnswers === questions.length) {
          SoundManager.stopAllSounds();
          SoundManager.playSound("levelTransitionSound").catch(console.error);

          if (!nextLevelExists) {
            // All levels complete — show results screen, never reset to level 1
            setTimeout(() => {
              handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
            }, 300);
            return;
          }

          setTimeout(() => {
            router.replace({
              pathname: "/user/quiz-screen",
              params: {
                level: nextLevel.toString(),
                isSelectedLevel: "false",
                accumulatedScore: newAccumulatedScore.toString(),
                gameStartTime: gameStartTimeRef.current.toString(),
                reload: Date.now().toString(),
              },
            });
          }, 300);
        } else {
          handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
        }
      } catch (error) {
        console.error("Error handling level completion:", error);
        handleGameEnd(
          accumulatedScore + levelScore,
          levelCorrectAnswers,
          false,
          pointsSaved ? 0 : levelScore
        );
      }
    },
    [currentLevel, accumulatedScore, gameStartTime, questions.length, handleGameEnd, isGuest, showRegistrationPrompt, preloadNextLevel]
  );

  // ##################################################################################
  // ANSWER & QUESTION MANAGEMENT
  // ##################################################################################

  const moveToNextQuestion = useCallback(() => {
    setCurrentQuestionIndex((prev) => prev + 1);
    setUserAnswer("");
    setIsAnswerWrong(false);
    setIsProcessing(false);
    startTimer();
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    setTimeout(() => {
      if (!showNumberPad) inputRef.current?.focus();
    }, 150);
  }, [startTimer, showNumberPad]);

  const handleSubmitAnswer = useCallback(
    async (isCorrect: boolean) => {
      if (isProcessing || !isQuizActive || !questions[currentQuestionIndex]) return;
      setIsProcessing(true);
      stopTimer();

      try {
        if (isCorrect) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => { });
          SoundManager.playSound("rightAnswerSoundEffect").catch(() => { });

          const pointsPerQuestion = currentLevel;
          const newQuizScore = quizScore + pointsPerQuestion;
          const newCorrectAnswers = correctAnswers + 1;

          setQuizScore(newQuizScore);
          setCorrectAnswers(newCorrectAnswers);
          setIsProcessing(false); // ← reset BEFORE navigating

          if (currentQuestionIndex >= questions.length - 1) {
            handleLevelComplete(newQuizScore, newCorrectAnswers);
          } else {
            moveToNextQuestion();
          }
        } else {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => { });
          SoundManager.playSound("wrongAnswerSoundEffect").catch(() => { });
          setIsAnswerWrong(true);
          setShowExplanation(true);
          setIsProcessing(false);
        }
      } catch (error) {
        console.error("handleSubmitAnswer error:", error);
        setIsProcessing(false);
      }
    },
    [
      isProcessing,
      isQuizActive,
      currentQuestionIndex,
      questions.length,
      quizScore,
      correctAnswers,
      currentLevel,
      stopTimer,
      handleLevelComplete,
      moveToNextQuestion,
    ]
  );

  const handleInputChange = useCallback(
    (text: string) => {
      if (!isQuizActive || showExplanation || isProcessing) return;
      setUserAnswer(text);
      if (text.trim() !== "") {
        const normalizedUserAnswer = text.trim().toLowerCase();
        const normalizedCorrect = questions[currentQuestionIndex]?.correctAnswer
          .trim()
          .toLowerCase();
        if (normalizedUserAnswer === normalizedCorrect) {
          handleSubmitAnswer(true);
        }
      }
    },
    [isQuizActive, showExplanation, isProcessing, questions, currentQuestionIndex, handleSubmitAnswer]
  );

  const handleManualSubmit = useCallback(() => {
    if (!userAnswer.trim() || isProcessing || showExplanation) return;
    const normalizedUserAnswer = userAnswer.trim().toLowerCase();
    const normalizedCorrect = questions[currentQuestionIndex]?.correctAnswer
      .trim()
      .toLowerCase();
    handleSubmitAnswer(normalizedUserAnswer === normalizedCorrect);
  }, [userAnswer, isProcessing, showExplanation, questions, currentQuestionIndex, handleSubmitAnswer]);

  const handleNumberPadSelect = useCallback(
    (selectedOption: number) => {
      if (isProcessing || !isQuizActive || showExplanation) return;
      const correctAnswer = questions[currentQuestionIndex]?.correctAnswer;
      const isCorrect = selectedOption === parseInt(correctAnswer);

      if (isCorrect) {
        setWrongSelection(null);
        setUserAnswer(selectedOption.toString());
        setTimeout(() => {
          handleSubmitAnswer(true);
        }, 100);
      } else {
        setWrongSelection(selectedOption);
        setTimeout(() => {
          setWrongSelection(null);
          handleSubmitAnswer(false); // ← THIS LINE was missing
        }, 500);
      }
    },
    [isProcessing, isQuizActive, showExplanation, questions, currentQuestionIndex, handleSubmitAnswer]
  );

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

  const shuffledOptions = useMemo(() => {
    const currentQuestion = questions[currentQuestionIndex];
    if (!currentQuestion) return [];

    const correctAnswer = parseInt(currentQuestion.correctAnswer);
    const options = [correctAnswer, correctAnswer + 10, correctAnswer - 5, correctAnswer + 20];

    const shuffled = [...options];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    return shuffled;
  }, [currentQuestionIndex, questions]);

  // ##################################################################################
  // GAME OVER & REVIVAL MANAGEMENT
  // ##################################################################################

  // Uses accumulatedScore + quizScore (not just quizScore) when already revived
  const handleViewResultsClick = useCallback(async () => {
    if (reviveCount < maxRevives) {
      // First game over → show popup with revive/scorecard options
      setShowGameOverPopup(true);
    } else {
      // Second time → no popup, silently play interstitial then go to results
      const finalScore = accumulatedScore + quizScore;
      if (!showAds) {                        // ← ADD
        handleGameEnd(finalScore, correctAnswers);
        return;
      }
      try {
        await adService.showInterstitialAd({
          onAdClosed: () => {
            setTimeout(() => handleGameEnd(finalScore, correctAnswers), 400);
          },
          onAdError: () => {
            handleGameEnd(finalScore, correctAnswers);
          },
        });
      } catch {
        handleGameEnd(finalScore, correctAnswers);
      }
    }
  }, [reviveCount, maxRevives, accumulatedScore, quizScore, correctAnswers, handleGameEnd, showAds]);

  const handleContinueWithAd = useCallback(() => {
    setShowGameOverPopup(false);
    setReviveCount(prev => prev + 1);
    setShowExplanation(false);
    setIsAnswerWrong(false);
    setIsTimeOut(false);
    setUserAnswer("");
    setIsQuizActive(true);
    startTimer();
    setTimeout(() => {
      if (!showNumberPad) inputRef.current?.focus();
    }, 150);
  }, [startTimer, showNumberPad]);

  const handleSeeScorecard = useCallback(() => {
    const currentScore = accumulatedScore + quizScore;
    const currentCorrect = correctAnswers;
    setShowGameOverPopup(false);
    setTimeout(() => handleGameEnd(currentScore, currentCorrect), 400);
  }, [accumulatedScore, quizScore, correctAnswers, handleGameEnd]);

  const handleQuitQuiz = useCallback(() => {
    Alert.alert("Quit Quiz?", "Are you sure you want to quit? Your progress will be saved.", [
      { text: "Resume", style: "cancel" },
      {
        text: "Quit",
        style: "destructive",
        onPress: async () => {
          cleanupQuiz();
          setIsQuizActive(false);
          setIsScreenFocused(false);

          const finalScore = accumulatedScore + quizScore;
          if (!showAds) {                          // ← ADD
            handleGameEnd(finalScore, correctAnswers, false);
            return;
          }
          try {
            await adService.showInterstitialAd({
              onAdClosed: () => {
                setTimeout(() => handleGameEnd(finalScore, correctAnswers, false), 400);
              },
              onAdError: () => {
                handleGameEnd(finalScore, correctAnswers, false);
              },
            });
          } catch {
            handleGameEnd(finalScore, correctAnswers, false);
          }
        },
      },
    ]);
  }, [handleGameEnd, accumulatedScore, quizScore, correctAnswers, cleanupQuiz, showAds]);

  // ##################################################################################
  // INITIALIZATION & LIFECYCLE
  // ##################################################################################

  const loadReviveSettings = useCallback(async () => {
    try {
      // Use REST API (server-cached) — adSettings is part of appConfig
      const { contentApi } = await import("../../utils/contentApi");
      const appConfig = await contentApi.getAppConfig();
      if (appConfig?.adSettings) {
        setMaxRevives(appConfig.adSettings.revivesPerSession ?? 1);
      }
    } catch (_) { }
  }, []);

  // Track the last-initialized params to detect level transitions
  const lastInitParamsRef = useRef<string>("");
  const quizSessionActiveRef = useRef(false);

  const handleQuizInit = useCallback(async () => {
    const currentParamsKey = `${params.level}_${params.reload || ''}_${params.isSelectedLevel}`;
    const isNewLevelOrReload = lastInitParamsRef.current !== currentParamsKey;
    
    // If params changed (level transition / reload) → always re-init
    if (!isNewLevelOrReload && quizSessionActiveRef.current) {
      // Same params, session still active (either playing or showing results)
      // Just restore focus and return — don't re-init
      setIsScreenFocused(true);
      return;
    }

    // Mark new session
    lastInitParamsRef.current = currentParamsKey;
    quizSessionActiveRef.current = true;
    setIsScreenFocused(true);

    const startTime =
      params.isSelectedLevel === "true" || !params.gameStartTime
        ? Date.now()
        : Number(params.gameStartTime);
    setGameStartTime(startTime);
    gameStartTimeRef.current = startTime;

    const accScore =
      params.isSelectedLevel === "true"
        ? 0
        : Number(params.accumulatedScore) || 0;
    setAccumulatedScore(accScore);

    resetQuizState();

    // Only block on questions — revive settings and user data load in background
    loadReviveSettings().catch(console.error);
    loadUserData().catch(console.error);

    // Guest quiz attempt limit gate
    if (isGuest && guestQuizCount >= GUEST_QUIZ_LIMIT) {
      setGuestLimitModalVisible(true);
      return; // Do NOT load questions
    }

    await loadQuestions();

    SoundManager.stopAllSounds();
  }, [
    params.isSelectedLevel, params.gameStartTime, params.accumulatedScore,
    params.level, params.reload,
    resetQuizState, loadUserData, loadQuestions, loadReviveSettings,
    isGuest, guestQuizCount,
  ]);

  useFocusEffect(
    useCallback(() => {
      SoundManager.stopAllSounds();
      handleQuizInit();
      return () => {
        setIsScreenFocused(false);
        // Mark session inactive so re-entering the screen starts fresh
        quizSessionActiveRef.current = false;
      };
    }, [handleQuizInit])
  );


  useEffect(() => {
    if (!loading && questions.length > 0 && !isQuizActive && !showExplanation) {
      setIsQuizActive(true);
      setTimeout(() => {
        startTimer();
        inputRef.current?.focus();
      }, 200);
      preloadNextLevel(); // background — no await, no blocking
    }
  }, [loading, questions.length, isQuizActive, showExplanation, startTimer, preloadNextLevel]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (appStateRef.current.match(/active/) && nextAppState === "background") {
        backgroundTimestampRef.current = Date.now();
        if (isQuizActive && !showExplanation) cleanupQuiz();
      } else if (
        appStateRef.current.match(/background/) &&
        nextAppState === "active"
      ) {
        const timeInBackground = backgroundTimestampRef.current
          ? Math.floor((Date.now() - backgroundTimestampRef.current) / 1000)
          : 0;
        const adjustedTime = Math.max(
          0,
          remainingTimeRef.current - timeInBackground
        );
        remainingTimeRef.current = adjustedTime;

        if (isQuizActive && !showExplanation && !isProcessing) {
          if (adjustedTime > 0) resumeTimer();
          else handleTimeUp();
        }
        backgroundTimestampRef.current = null;
      }
      appStateRef.current = nextAppState;
    };

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription?.remove();
  }, [cleanupQuiz, isQuizActive, showExplanation, isProcessing, resumeTimer, handleTimeUp]);

  useEffect(() => {
    if (!showNumberPad && isQuizActive && !isProcessing && !showExplanation) {
      const timer = setTimeout(() => {
        isSwitchingRef.current = false;
        if (!showNumberPad) inputRef.current?.focus();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [showNumberPad, isQuizActive, isProcessing, showExplanation]);

  useEffect(() => {
    const backAction = () => {
      // ALWAYS block back navigation on quiz screen — never allow accidental exit
      if (isQuizActive && isScreenFocused) {
        handleQuitQuiz();
      }
      return true; // Always consume back press — prevents silent exit
    };
    const backHandler = BackHandler.addEventListener("hardwareBackPress", backAction);
    return () => backHandler.remove();
  }, [isQuizActive, isScreenFocused, handleQuitQuiz]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cleanupQuiz();
    };
  }, [cleanupQuiz]);

  // ##################################################################################
  // RENDER HELPERS
  // ##################################################################################

  const getTimerColor = useCallback(() => {
    const percentage = timeLeft / QUIZ_TIME_LIMIT;
    if (percentage > 0.6) return "#10B981";
    if (percentage > 0.3) return "#F59E0B";
    return "#EF4444";
  }, [timeLeft]);

  const renderQuestion = useCallback(() => {
    if (!questions[currentQuestionIndex]) {
      return (
        <View className="bg-white dark:bg-dark-surface overflow-hidden rounded-2xl border border-black dark:border-dark-border min-h-[200px] justify-center items-center">
          <ActivityIndicator size="large" color="#F97316" />
        </View>
      );
    }

    const question = questions[currentQuestionIndex];

    const isInputEditable =
      isQuizActive && !showExplanation && isScreenFocused && !showNumberPad;

    return (
      <View className="bg-surface dark:bg-dark-surface overflow-hidden rounded-2xl border border-border-warm dark:border-dark-border">
        <Text className="text-2xl font-black bg-surface-warm dark:bg-dark-elevated px-2 py-6 text-text-primary dark:text-dark-text-primary text-center">
          {question.questionText}
        </Text>
        <View className="p-5">
          <TextInput
            ref={inputRef}
            className={`bg-custom-gray dark:bg-gray-800 p-4 py-2 rounded-xl text-xl text-center text-black dark:text-gray-50 border ${isAnswerWrong ? "border-red-500" : "border-gray-100 dark:border-dark-border"
              } ${isProcessing ? "opacity-50" : ""}`}
            value={userAnswer}
            onChangeText={handleInputChange}
            onSubmitEditing={handleManualSubmit}
            placeholder="Type Your Answer"
            placeholderTextColor={isDark ? "#9CA3AF" : "#555"}
            keyboardType="decimal-pad"
            returnKeyType="done"
            editable={isInputEditable}
            autoFocus={false}
          />
        </View>
      </View>
    );

  }, [
    questions,
    currentQuestionIndex,
    isQuizActive,
    showExplanation,
    isProcessing,
    isScreenFocused,
    showNumberPad,
    userAnswer,
    isAnswerWrong,
    handleInputChange,
    handleManualSubmit,
  ]);

  const renderExplanation = useCallback(() => {
    if (!showExplanation || !questions[currentQuestionIndex]) return null;

    const question = questions[currentQuestionIndex];

    return (
      <View className="bg-white dark:bg-dark-surface border border-border-warm dark:border-dark-border p-0 rounded-2xl mt-3 overflow-hidden">
        <View className="flex-row items-center mb-2 p-4 border-b border-border-warm dark:border-dark-border bg-light-orange dark:bg-dark-elevated">
          <Text className="text-red-600 dark:text-red-400 font-bold text-lg text-center w-full">
            {isTimeOut ? "Time's Up!" : "Incorrect"}
          </Text>
        </View>
        <View className="flex flex-col items-center gap-2 p-4">
          <Text className="text-text-primary dark:text-dark-text-primary text-2xl font-black mb-2">
            Explanation
          </Text>
          {question.explanation && (
            <View style={{ maxHeight: 150, width: "100%" }}>
              <ScrollView
                showsVerticalScrollIndicator={true}
                nestedScrollEnabled={true}
                keyboardShouldPersistTaps="handled"
                persistentScrollbar={true}
                contentContainerStyle={{
                  paddingVertical: 10,
                  paddingRight: 15,
                  backgroundColor: isDark ? "#111820" : "#fafafa",
                }}
              >
                <Text className="text-text-primary dark:text-dark-text-secondary text-base font-medium mb-4 text-center p-2">
                  {question.explanation}
                </Text>
              </ScrollView>
            </View>
          )}
          <TouchableOpacity
            className="bg-primary px-6 py-3 rounded-xl"
            onPress={handleViewResultsClick}
          >
            <Text className="text-white font-bold text-base">View Results</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }, [showExplanation, questions, currentQuestionIndex, isTimeOut, handleViewResultsClick]);

  // Render: Loading and Network Error States
  if (networkError) {
    return (
      <View className="flex-1 bg-primary justify-center items-center p-4">
        <Text className="text-white text-xl mb-4 text-center">Network Error</Text>
        <Text className="text-gray-300 text-center mb-6">
          Please check your internet connection and try again.
        </Text>
        <TouchableOpacity className="bg-white dark:bg-dark-surface px-6 py-3 rounded-xl" onPress={loadQuestions}>
          <Text className="text-primary font-bold">Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ##################################################################################
  // RENDER: MAIN QUIZ SCREEN
  // ##################################################################################

  return (
    <>
      {/* HEADER */}
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginHorizontal: 4, marginTop: 12, borderRadius: 17, height: 72 }}
      >
        <View className="px-5 flex-1 justify-center">
          <View className="flex-row justify-between items-center">
            <Text className="text-white text-2xl font-black tracking-tight">
              Level {currentLevel}
            </Text>
            <View className="flex-row items-center gap-3">
              <View className="flex-row items-center bg-white/20 px-3 py-1 rounded-full">
                <Text className="text-white text-sm font-black">
                  {accumulatedScore + quizScore} pts
                </Text>
              </View>
              <View className="flex-row items-center bg-yellow-500 px-3 py-1 rounded-full">
                <Text className="text-white text-sm font-black">
                  Best: {currentHighScore}
                </Text>
              </View>
            </View>
          </View>
        </View>
      </LinearGradient>

      {/* MAIN CONTENT */}
      <ScrollView
        className="flex-1 bg-background dark:bg-dark-bg"
        ref={scrollViewRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1 }}
        scrollEnabled={true}
        bounces={false}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          className="flex-1 bg-background dark:bg-dark-bg p-4"
        >
          <View className="flex-row justify-between items-center mb-3">
            <View className="items-center">
              <CircularProgress
                size={70}
                strokeWidth={8}
                color="#F97316"
                progress={(currentQuestionIndex + 1) / maxDisplayQuestions}
                text={`${currentQuestionIndex + 1}/${maxDisplayQuestions}`}
                isDark={isDark}
              />
            </View>
            <View className="flex-1 ml-4">
              <View className="flex-row justify-between mb-1">
                <Text className="text-primary">Time Remaining:</Text>
                <Text className="text-primary font-bold">{timeLeft}s</Text>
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

          {renderQuestion()}

          {!showExplanation && (
            <>
              <View className="items-start mb-4 mt-4">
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
                            ? "bg-red-200 dark:bg-red-900/30 border-red-500"
                            : "bg-light-orange dark:bg-dark-elevated border-orange-500 dark:border-primary/40"
                            } h-20 rounded-2xl items-center justify-center border-2`}
                          onPress={() => handleNumberPadSelect(option)}
                          activeOpacity={0.7}
                          style={{ elevation: 2 }}
                          disabled={isProcessing}
                        >
                          <Text
                            className={`text-2xl font-black ${isWrong ? "text-red-900 dark:text-red-400" : "text-gray-800 dark:text-dark-text-primary"
                              }`}
                          >
                            {option}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
            </>
          )}

          {renderExplanation()}

        </KeyboardAvoidingView>
      </ScrollView>

      {/* GAME OVER AD POPUP */}
      <GameOverAdPopup
        visible={showGameOverPopup}
        onContinueWithAd={handleContinueWithAd}
        onSeeScorecard={handleSeeScorecard}
        canRevive={reviveCount < maxRevives}
        score={accumulatedScore + quizScore}
      />

      {/* GUEST QUIZ LIMIT MODAL */}
      <RegistrationPromptModal
        visible={guestLimitModalVisible}
        reason="Register to continue playing & save your scores"
        onClose={() => {
          setGuestLimitModalVisible(false);
          router.replace("/user/home");
        }}
        onRegister={() => {
          setGuestLimitModalVisible(false);
          router.push("/signup");
        }}
      />
    </>
  );
}
