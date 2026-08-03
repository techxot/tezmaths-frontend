// app/user/home.tsx
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { get, ref } from "firebase/database";
import UserListenerService from "../../utils/UserListenerService";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  AppState,
  AppStateStatus,
  BackHandler,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { useAds } from "../../utils/adContext";
import { BANNER_AD_UNIT_ID } from "../../utils/adService";
import { getRandomQuote } from "../../utils/mathQuotes";
import { checkStreakDecay } from "../../utils/streakManager";
import { DataManager } from "@/utils/DataManager";
import { useTheme } from "../../contexts/ThemeContext";
import { useGuestMode } from "../../utils/GuestModeContext";
import RegistrationPromptModal from "../../components/RegistrationPromptModal";

// ─── Constants ────────────────────────────────────────────────────────────────
const FETCH_THROTTLE_MS = 5 * 60 * 1000;

// ─── Exam banner storage key ─────────────────────────────────────────────
const EXAM_STORAGE_KEY = "examCountdownData";

const USER_FIELDS: Array<string> = [
  "username",
  "fullName",
  "avatar",
  "referrals",
  "totalPoints",
  "highScore",
  "streak",
  "xp",
  "currentLevel",
  "highestCompletedLevelCompleted",
];

// ─── Interfaces ───────────────────────────────────────────────────────────────

interface Quiz {
  id: string;
  level: number;
  title?: string;
  description?: string;
  questions?: any[];
  [key: string]: any;
}

interface UserData {
  username: string;
  fullName: string;
  avatar?: number;
  referrals: number;
  totalPoints: number;
  highScore: number;
  streak: number;
  currentLevel: number;
  highestCompletedLevelCompleted: number;
}

interface AppData {
  maxLevel: number;
  availableLevels: number[];
  finishedQuizzes: Quiz[];
  highestCompletedLevelCompleted: number;
  isAllLevelsComplete: boolean;
  completedLevels: number[];
  lastUpdated?: number;
}

// ─── Exam data interface ──────────────────────────────────────────────────
interface ExamData {
  examName: string;
  examDate: string; // stored as YYYY-MM-DD
}

interface TimeLeft {
  days: number;
  hours: number;
  minutes: number;
  isComplete: boolean;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

const calculateTimeLeft = (examDateISO: string): TimeLeft => {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(examDateISO);
  target.setHours(0, 0, 0, 0);
  const diff = target.getTime() - now.getTime();

  if (diff < 0) return { days: 0, hours: 0, minutes: 0, isComplete: true };

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

  return { days, hours, minutes, isComplete: false };
};

// Parses DD/MM/YYYY → YYYY-MM-DD. Returns null if invalid.
const parseDateInput = (input: string): string | null => {
  const parts = input.trim().split('/');
  if (parts.length !== 3) return null;
  const [dd, mm, yyyy] = parts;
  if (!dd || !mm || !yyyy || yyyy.length !== 4) return null;

  const day = parseInt(dd, 10);
  const month = parseInt(mm, 10);
  const year = parseInt(yyyy, 10);

  // Basic range checks
  if (isNaN(day) || isNaN(month) || isNaN(year)) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (year < 2024 || year > 2040) return null;  // year bounds

  const dateStr = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;
  // Catch invalid days like 31 Feb
  if (d.getMonth() + 1 !== month || d.getDate() !== day) return null;

  // Must not be in the past (compare date-only, no time)
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (d < today) return null;

  return dateStr;
};

// Formats YYYY-MM-DD → DD/MM/YYYY for input display
const formatDateForInput = (isoDate: string): string => {
  const [yyyy, mm, dd] = isoDate.split("-");
  return `${dd}/${mm}/${yyyy}`;
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function HomeScreen() {
  const { isDark } = useTheme();
  const { isGuest } = useGuestMode();
  const [guestPromptVisible, setGuestPromptVisible] = useState(false);
  const [guestPromptReason, setGuestPromptReason] = useState("");
  const [guestBannerDismissed, setGuestBannerDismissed] = useState(false);
  const backHandlerRef = useRef<ReturnType<
    typeof BackHandler.addEventListener
  > | null>(null);

  const LEVEL_STORAGE_KEY = "highestLevelReached";

  const router = useRouter();
  const { showAds } = useAds();
  const [currentQuote, setCurrentQuote] = useState(getRandomQuote());
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [isRefreshLoading, setIsRefreshLoading] = useState(false);

  // ─── Minimum 3-second splash on very first open ───────────────────────
  const [splashMinTimeElapsed, setSplashMinTimeElapsed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSplashMinTimeElapsed(true), 3000);
    return () => clearTimeout(timer);
  }, []);

  // Cleanup all pending timeouts on unmount
  useEffect(() => {
    return () => {
      for (const id of pendingHomeTimeouts.current) {
        clearTimeout(id);
      }
      pendingHomeTimeouts.current.clear();
    };
  }, []);
  // ─────────────────────────────────────────────────────────────────────────

  const lastFetchTimeRef = useRef<number>(0);

  // Track pending timeouts for cleanup on unmount
  const pendingHomeTimeouts = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // User State
  const [userName, setUserName] = useState("");
  const [userPoints, setUserPoints] = useState(0);
  const [fullName, setFullName] = useState("Unavailable");
  const [referrals, setReferrals] = useState(0);
  const [userStreak, setUserStreak] = useState(0);
  const [currentLevel, setCurrentLevel] = useState(1);
  const [streakPopupType, setStreakPopupType] = useState("manual");

  // Quiz State
  const [availableLevels, setAvailableLevels] = useState<number[]>([]);
  const [highestCompletedLevelCompleted, setHighestCompletedLevelComplete] = useState(0);
  const [finishedQuizzes, setFinishedQuizzes] = useState<Quiz[]>([]);
  const [maxLevel, setMaxLevel] = useState(1);

  // UI State
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showStreakPopup, setShowStreakPopup] = useState(false);
  const [streakPopupMessage, setStreakPopupMessage] = useState("");
  const [isAllLevelsComplete, setIsAllLevelsComplete] = useState(false);
  const [completedLevels, setCompletedLevels] = useState<number[]>([]);
  const [showExitDialog, setShowExitDialog] = useState(false);

  // ─── Exam Banner State ────────────────────────────────────────────────
  const [examData, setExamData] = useState<ExamData | null>(null);
  const [examTimeLeft, setExamTimeLeft] = useState<TimeLeft | null>(null);
  const [showExamModal, setShowExamModal] = useState(false);
  const [examNameInput, setExamNameInput] = useState("");
  const [examDateInput, setExamDateInput] = useState(""); // DD/MM/YYYY

  // Animation refs
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const animatedValue = useRef(new Animated.Value(270)).current;

  // App state tracking
  const appStateRef = useRef(AppState.currentState);
  const backgroundTimeRef = useRef<number | null>(null);

  const loadExamData = useCallback(async () => {
    try {
      const stored = await AsyncStorage.getItem(EXAM_STORAGE_KEY);
      if (stored) {
        const parsed: ExamData = JSON.parse(stored);
        setExamData(parsed);
        setExamTimeLeft(calculateTimeLeft(parsed.examDate));
      }
    } catch (_) { }
  }, []);

  // ─── Save exam data to AsyncStorage ───────────────────────────────────
  const saveExamData = async (data: ExamData) => {
    try {
      await AsyncStorage.setItem(EXAM_STORAGE_KEY, JSON.stringify(data));
      setExamData(data);
      setExamTimeLeft(calculateTimeLeft(data.examDate));
    } catch (_) { }
  };

  // ─── Clear exam data ─────────────────────────────────────────────────
  const clearExamData = async () => {
    try {
      await AsyncStorage.removeItem(EXAM_STORAGE_KEY);
      setExamData(null);
      setExamTimeLeft(null);
    } catch (_) { }
  };

  // ─── Handle save from modal ──────────────────────────────────────────
  const handleSaveExam = () => {
    const trimmedName = examNameInput.trim();
    if (!trimmedName) {
      Alert.alert('Missing Info', 'Please enter the exam name.');
      return;
    }

    const parts = examDateInput.trim().split('/');
    const [dd, mm, yyyy] = parts;
    const year = parseInt(yyyy || '', 10);

    if (year < 2024 || year > 2040) {
      Alert.alert('Invalid Year', 'Year must be between 2024 and 2040.');
      return;
    }

    const parsedDate = parseDateInput(examDateInput);
    if (!parsedDate) {
      // Check if it's a past date specifically
      const rawParts = examDateInput.split('/');
      if (rawParts.length === 3) {
        const testStr = `${rawParts[2]}-${rawParts[1]?.padStart(2, '0')}-${rawParts[0]?.padStart(2, '0')}`;
        const d = new Date(testStr);
        const today = new Date(); today.setHours(0, 0, 0, 0);
        if (!isNaN(d.getTime()) && d < today) {
          Alert.alert('Past Date', 'Exam date cannot be in the past.');
          return;
        }
      }
      Alert.alert('Invalid Date', 'Please enter a valid date in DD/MM/YYYY format.');
      return;
    }

    saveExamData({ examName: trimmedName, examDate: parsedDate });
    setShowExamModal(false);
  };

  // ─── Open modal — pre-fill if exam already set ───────────────────────
  const openExamModal = () => {
    if (examData) {
      setExamNameInput(examData.examName);
      setExamDateInput(formatDateForInput(examData.examDate));
    } else {
      setExamNameInput("");
      setExamDateInput("");
    }
    setShowExamModal(true);
  };

  // ─── Load exam on mount ───────────────────────────────────────────────
  useEffect(() => {
    loadExamData();
  }, []);

  // ─── Update countdown every minute ───────────────────────────────────
  useEffect(() => {
    if (!examData) return;
    const interval = setInterval(() => {
      setExamTimeLeft(calculateTimeLeft(examData.examDate));
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [examData]);

  // ─── Countdown display helper ────────────────────────────────────────
  const getTimerDisplay = (): { value: string; unit: string } | null => {
    if (!examTimeLeft) return null;
    if (examTimeLeft.isComplete) return { value: "✓", unit: "COMPLETED" };
    if (examTimeLeft.days > 0)
      return {
        value: examTimeLeft.days.toString(),
        unit: examTimeLeft.days === 1 ? "DAY LEFT" : "DAYS LEFT",
      };
    if (examTimeLeft.hours > 0)
      return {
        value: examTimeLeft.hours.toString(),
        unit: examTimeLeft.hours === 1 ? "HOUR LEFT" : "HOURS LEFT",
      };
    if (examTimeLeft.minutes > 0)
      return { value: examTimeLeft.minutes.toString(), unit: "MINS LEFT" };
    return { value: "🎯", unit: "TODAY!" };
  };

  // ─── Cache: load ─────────────────────────────────────────────────────────────

  const loadCachedData = async (): Promise<boolean> => {
    try {
      const [cachedUserData, cachedAppData] = await Promise.all([
        AsyncStorage.getItem("userData"),
        AsyncStorage.getItem("appData"),
      ]);
      if (cachedUserData) {
        const userData = JSON.parse(cachedUserData);
        updateUserState(userData);
      }
      if (cachedAppData) {
        const appData = JSON.parse(cachedAppData);
        updateAppState(appData);
      }
      return !!(cachedUserData || cachedAppData);
    } catch (error) {
      return false;
    }
  };

  // ─── Firebase fetchers ────────────────────────────────────────────────────────

  const fetchUserData = async (userId: string): Promise<Record<string, any>> => {
    try {
      // profile + stats + progress are all streamed live by UserListenerService.
      // After the first load the listener cache is always populated, so skip the
      // Firebase read entirely and return the in-memory data directly.
      // We only fall back to a one-shot progress get() on the very first call
      // (hasLoadedOnce === false) when the listener may not have fired yet.
      const cachedUserData = UserListenerService.getInstance().getLastData();
      if (cachedUserData && Object.keys(cachedUserData).length > 0) {
        return cachedUserData;
      }
      // First-load fallback: listener hasn't fired yet — fetch all three subnodes
      const [profileSnap, statsSnap, progressSnap] = await Promise.all([
        get(ref(database, `users/${userId}/profile`)),
        get(ref(database, `users/${userId}/stats`)),
        get(ref(database, `users/${userId}/progress`)),
      ]);
      return {
        ...(profileSnap.exists() ? profileSnap.val() : {}),
        ...(statsSnap.exists() ? statsSnap.val() : {}),
        ...(progressSnap.exists() ? progressSnap.val() : {}),
      };
    } catch { return UserListenerService.getInstance().getLastData() || {}; }
  };

  const fetchMaxLevel = async (): Promise<number> => {
    try {
      // Try to get max level from the levels cache that level-select maintains
      const cached = await AsyncStorage.getItem("availableQuizLevels");
      if (cached) {
        const levels: number[] = JSON.parse(cached);
        if (Array.isArray(levels) && levels.length > 0) {
          return Math.max(...levels);
        }
      }
      return 0; // Will fallback to userData.currentLevel
    } catch (_) {
      return 0;
    }
  };


  // ─── Utilities ────────────────────────────────────────────────────────────────

  const processHighScore = (value: any): number => {
    if (value === null || value === undefined || isNaN(Number(value))) return 0;
    const numValue = Number(value);
    if (numValue < 0) return 0;
    return numValue % 1 !== 0 ? Math.round(numValue * 10) / 10 : numValue;
  };

  // ─── Data processing ──────────────────────────────────────────────────────────

  const processAndUpdateData = async (
    userData: any,
    cachedMaxLevel: number,
    completedQuizzes: any
  ) => {
    const processedUserData: UserData = {
      username: userData.username || "User",
      fullName: userData.fullName || "Unavailable",
      referrals: userData.referrals || 0,
      totalPoints: userData.totalPoints || 0,
      highScore: processHighScore(userData.highScore),
      streak: userData.streak || 0,
      currentLevel: userData.currentLevel || 1,
      highestCompletedLevelCompleted: userData.highestCompletedLevelCompleted || 0,
    };
    updateUserState(processedUserData);

    // Use the max level from levels cache, or fallback to user's currentLevel
    const calculatedMaxLevel = cachedMaxLevel > 0
      ? cachedMaxLevel
      : processedUserData.currentLevel;

    const completedLevelsSet = new Set<number>();
    Object.entries(completedQuizzes).forEach(([_key, entry]: [string, any]) => {
      if (entry?.completed && entry?.level) {
        completedLevelsSet.add(Number(entry.level));
      }
    });
    // Also derive from userData.completedLevels if available
    if (userData.completedLevels) {
      Object.entries(userData.completedLevels).forEach(([level, isCompleted]: [string, any]) => {
        if (isCompleted === true) {
          completedLevelsSet.add(parseInt(level));
        }
      });
    }

    const availableLevelsArray = Array.from(
      { length: processedUserData.currentLevel },
      (_, i) => i + 1
    );

    const storedLevel = await AsyncStorage.getItem(LEVEL_STORAGE_KEY);
    const highestCompleted = storedLevel ? Number(storedLevel) : 0;

    const appData: AppData = {
      maxLevel: calculatedMaxLevel,
      availableLevels: availableLevelsArray,
      finishedQuizzes: [],
      highestCompletedLevelCompleted: highestCompleted,
      isAllLevelsComplete: processedUserData.currentLevel >= calculatedMaxLevel,
      completedLevels: Array.from(completedLevelsSet),
    };
    updateAppState(appData);
    return appData;
  };

  // ─── State updaters ───────────────────────────────────────────────────────────

  const updateUserState = (userData: UserData) => {
    setUserName(userData.fullName || userData.username);
    setFullName(userData.fullName);
    setReferrals(userData.referrals || 0);
    setUserPoints(processHighScore(userData.highScore));
    setUserStreak(userData.streak || 0);
    setCurrentLevel(userData.currentLevel || 1);
  };

  const updateAppState = (appData: AppData) => {
    setMaxLevel(appData.maxLevel || 1);
    setAvailableLevels(appData.availableLevels || []);
    setFinishedQuizzes(appData.finishedQuizzes || []);
    setHighestCompletedLevelComplete(appData.highestCompletedLevelCompleted || 0);
    setIsAllLevelsComplete(appData.isAllLevelsComplete || false);
    setCompletedLevels(appData.completedLevels || []);
  };

  // ─── Cache: write ─────────────────────────────────────────────────────────────

  const cacheAllData = async (userData: any, freshAppData?: AppData) => {
    try {
      const userDataToCache = {
        username: userData.username || "User",
        fullName: userData.fullName || "Unavailable",
        avatar: userData.avatar || 0,
        referrals: userData.referrals || 0,
        totalPoints: userData.totalPoints || 0,
        highScore: processHighScore(userData.highScore),
        streak: userData.streak || 0,
        xp: userData.xp || 0,
        currentLevel: userData.currentLevel || 1,
        highestCompletedLevelCompleted: userData.highestCompletedLevelCompleted || 0,
        completedLevels: userData.completedLevels || {},
      };

      const appDataToCache = {
        maxLevel: freshAppData?.maxLevel ?? (userData.currentLevel || 1),
        availableLevels: freshAppData?.availableLevels ?? [],
        finishedQuizzes: freshAppData?.finishedQuizzes ?? [],
        isAllLevelsComplete: freshAppData?.isAllLevelsComplete ?? false,
        lastUpdated: Date.now(),
        completedLevels: freshAppData?.completedLevels ?? [],
      };

      await Promise.all([
        AsyncStorage.setItem("userData", JSON.stringify(userDataToCache)),
        AsyncStorage.setItem("appData", JSON.stringify(appDataToCache)),
      ]);
      DataManager.setUserData(userDataToCache);
    } catch (error) { }
  };

  // ─── Main loader ──────────────────────────────────────────────────────────────

  const loadAllData = useCallback(
    async (forceRefresh = false, isFromNavigation = false) => {
      const userId = auth.currentUser?.uid;
      if (!userId) {
        setLoading(false);
        return;
      }

      const now = Date.now();
      if (
        !forceRefresh &&
        hasLoadedOnce &&
        now - lastFetchTimeRef.current < FETCH_THROTTLE_MS
      ) {
        await loadCachedData();
        setLoading(false);
        return;
      }

      try {
        const shouldShowQuoteLoading =
          !hasLoadedOnce && !isFromNavigation && !isRefreshLoading;

        if (shouldShowQuoteLoading || isRefreshLoading) {
          if (shouldShowQuoteLoading) setCurrentQuote(getRandomQuote());
          setLoading(true);
        }

        // Reduced to 0 - no artificial wait needed, data loads fast enough
        const minLoadingDelay = Promise.resolve();

        const dataLoadingPromise = async () => {
          const hasCachedData = await loadCachedData();

          // kill quote immediately if cache exists
          if (hasCachedData) {
            setLoading(false);
          }

          const [userData, cachedMaxLevel] = await Promise.all([
            fetchUserData(userId),
            fetchMaxLevel(),
          ]);

          const completedQuizzes = userData.completedQuizzes || {};

          const freshAppData = await processAndUpdateData(userData, cachedMaxLevel, completedQuizzes);
          await cacheAllData(userData, freshAppData);

          lastFetchTimeRef.current = Date.now();
        };

        await Promise.all([dataLoadingPromise(), minLoadingDelay]);
        setHasLoadedOnce(true);
        setIsInitialLoad(false);
      } catch (error) {
      } finally {
        setLoading(false);
      }
    },
    [hasLoadedOnce, isRefreshLoading]
  );

  // ─── Exit handlers ────────────────────────────────────────────────────────────

  const showExitConfirmation = () => setShowExitDialog(true);
  const handleExitApp = () => { setShowExitDialog(false); BackHandler.exitApp(); };
  const handleResumeApp = () => setShowExitDialog(false);

  // ─── Back handler ─────────────────────────────────────────────────────────────

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (!showExitDialog) showExitConfirmation();
        return true;
      };
      backHandlerRef.current?.remove?.();
      backHandlerRef.current = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => { backHandlerRef.current?.remove?.(); backHandlerRef.current = null; };
    }, [showExitDialog])
  );

  // ─── Blocked rooms cleanup ───────────────────────────────────────────────────

  useEffect(() => {
    const checkBlockedRoomsOnAppStart = async () => {
      try {
        const blockedRooms = JSON.parse(
          (await AsyncStorage.getItem("blockedRooms")) || "[]"
        );
        for (const blockedRoomId of blockedRooms) {
          await AsyncStorage.removeItem(`battleState_${blockedRoomId}`);
          await AsyncStorage.removeItem(`roomData_${blockedRoomId}`);
        }
      } catch (error) {
        console.error("Error checking blocked rooms on app start:", error);
      }
    };
    checkBlockedRoomsOnAppStart();
  }, []);

  // ─── AppState handler ─────────────────────────────────────────────────────────

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (appStateRef.current === "active" && nextAppState === "background") {
        backgroundTimeRef.current = Date.now();
      } else if (appStateRef.current === "background" && nextAppState === "active") {
        const backgroundTime = backgroundTimeRef.current;
        if (backgroundTime) {
          const timeInBackground = Date.now() - backgroundTime;
          if (timeInBackground < 2000) setShowExitDialog(false);
        }
        const timeSinceFetch = Date.now() - lastFetchTimeRef.current;
        if (timeSinceFetch > FETCH_THROTTLE_MS) {
          loadAllData();
        }
      } else if (nextAppState === "active") {
        const timeSinceFetch = Date.now() - lastFetchTimeRef.current;
        if (timeSinceFetch > FETCH_THROTTLE_MS) {
          loadAllData(false, true);
        }
      }
      appStateRef.current = nextAppState;
    };
    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription.remove();
  }, [loadAllData]);

  // ─── Real-time user listener (via centralized UserListenerService) ────────────

  useEffect(() => {
    SoundManager.unloadAll();
    const userId = auth.currentUser?.uid;
    if (!userId) return;

    const service = UserListenerService.getInstance();
    const unsubscribe = service.subscribe((data) => {
      // Defer state update to next tick to avoid "Cannot update component while rendering another"
      setTimeout(() => {
        const processedUserData: UserData = {
          username: data.username || "User",
          fullName: data.fullName || "Unavailable",
          avatar: data.avatar || 0,
          referrals: data.referrals || 0,
          totalPoints: data.totalPoints || 0,
          highScore: processHighScore(data.highScore),
          streak: data.streak || 0,
          currentLevel: data.currentLevel || 1,
          highestCompletedLevelCompleted: data.highestCompletedLevelCompleted || 0,
        };
        updateUserState(processedUserData);
        AsyncStorage.setItem(
          "userData",
          JSON.stringify(processedUserData)
        ).catch(() => {});
      }, 0);
    });
    return unsubscribe;
  }, []);

  // ─── Streak logic ─────────────────────────────────────────────────────────────

  const params = useLocalSearchParams();

  const checkAndUpdateStreak = useCallback(async () => {
    const userId = auth.currentUser?.uid;
    if (!userId) return;
    try {
      const showStreakPopupFlag = await AsyncStorage.getItem("showStreakPopup");
      if (showStreakPopupFlag) {
        // ← FIX: read the saved streak value directly from AsyncStorage
        //   (streakManager writes it there after updating Firebase)
        const savedStreak = await AsyncStorage.getItem("streak");
        const freshStreak = savedStreak ? parseInt(savedStreak, 10) : 0;

        setUserStreak(freshStreak);
        setStreakPopupMessage(`Day ${freshStreak} completed! 🔥`);
        setStreakPopupType("completion");
        setShowStreakPopup(true);
        await AsyncStorage.removeItem("showStreakPopup");
        const streakTimerId = setTimeout(() => {
          pendingHomeTimeouts.current.delete(streakTimerId);
          setShowStreakPopup(false);
        }, 10000);
        pendingHomeTimeouts.current.add(streakTimerId);
      } else {
        const decayResult = await checkStreakDecay();
        if (decayResult.decayed) {
          setUserStreak(0);
        } else {
          // Read streak from the in-memory cache — UserListenerService already
          // streams users/{uid}/stats so a separate one-shot get() is redundant.
          const cached = UserListenerService.getInstance().getLastData();
          if (cached?.streak !== undefined) {
            setUserStreak(cached.streak || 0);
          }
        }
      }
    } catch (error) {
      console.error("Error checking streak:", error);
    }
  }, [params.quizCompleted]);

  const checkStreakDecayOnFocus = useCallback(async () => {
    await checkStreakDecay();
  }, []);

  const handleStreakIconPress = () => {
    setStreakPopupType("manual");
    setStreakPopupMessage("");
    setShowStreakPopup(true);
  };

  // ─── Focus effect ─────────────────────────────────────────────────────────────

  useFocusEffect(
    useCallback(() => {
      const immediateCleanup = async () => {
        try { await SoundManager.nukeSounds(); } catch (error) { }
      };
      immediateCleanup();
      const isFromNavigation = hasLoadedOnce;
      loadAllData(false, isFromNavigation);
      checkStreakDecayOnFocus();
      checkAndUpdateStreak();
      return () => { SoundManager.nukeSounds().catch(console.error); };
    }, [loadAllData, checkStreakDecayOnFocus, checkAndUpdateStreak, hasLoadedOnce])
  );

  // ─── Pull-to-refresh ──────────────────────────────────────────────────────────

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setIsRefreshLoading(true);
    await loadAllData(true);
    setRefreshing(false);
    setIsRefreshLoading(false);
  }, [loadAllData]);

  // ─── Animations ───────────────────────────────────────────────────────────────

  useEffect(() => {
    const startZoomAnimation = () => {
      Animated.loop(
        Animated.sequence([
          Animated.timing(scaleAnim, { toValue: 1.05, duration: 500, useNativeDriver: true }),
          Animated.timing(scaleAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
        ])
      ).start();
    };
    startZoomAnimation();
  }, [scaleAnim]);

  useEffect(() => {
    const textWidth = 270;
    const startAnimation = () => {
      animatedValue.setValue(textWidth);
      Animated.timing(animatedValue, {
        toValue: -textWidth,
        duration: 8000,
        useNativeDriver: true,
      }).start(() => startAnimation());
    };
    startAnimation();
  }, [animatedValue]);

  useEffect(() => {
    if (params.quizCompleted === "true") {
      const streakCheckTimer = setTimeout(() => {
        pendingHomeTimeouts.current.delete(streakCheckTimer);
        checkAndUpdateStreak();
      }, 500);
      pendingHomeTimeouts.current.add(streakCheckTimer);
      return () => {
        clearTimeout(streakCheckTimer);
        pendingHomeTimeouts.current.delete(streakCheckTimer);
      };
    }
  }, [params.quizCompleted, checkAndUpdateStreak]);

  // ─── Loading / splash screen ──────────────────────────────────────────────────
  // Show splash on very first open until BOTH data is ready AND 3 seconds have passed.
  // On all subsequent visits (hasLoadedOnce already true when focus fires) skip entirely.

  if ((!splashMinTimeElapsed || loading) && isInitialLoad && !hasLoadedOnce) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center px-4">
        <View className="bg-white dark:bg-dark-bg w-full max-w-sm">
          <View className="p-6 flex flex-col items-center gap-5">
            <View className="relative">
              <Image
                source={require("../../assets/icons/lamp.png")}
                style={{ width: 80, height: 80 }}
              />
            </View>
            <View className="flex flex-col items-center gap-3">
              <Text className="text-2xl font-bold text-center text-stone-900 dark:text-gray-50 leading-8">
                {currentQuote}
              </Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  // ─── Derived exam display values ──────────────────────────────────────────────

  const timerDisplay = getTimerDisplay();
  const examIsComplete = examTimeLeft?.isComplete === true;

  // ─── Main render ──────────────────────────────────────────────────────────────

  return (
    <View className="flex-1 bg-white dark:bg-dark-bg">
      {/* HEADER */}
      <LinearGradient
        colors={isDark ? ["#1A1A2E", "#25253A"] : ["#F05A2A", "#E04010"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginTop: 20 }}
      >
        <View className="px-4 py-4">
          <View className="flex-row justify-between items-center">
            <Text className="text-white text-3xl font-black">TezMaths</Text>
            <View className="flex-row items-center gap-4">
              <TouchableOpacity className="items-center" onPress={handleStreakIconPress}>
                <View className="flex-row items-center bg-primary p-1 pl-4 rounded-full">
                  <Text className="text-white text-sm font-black">Day {userStreak}</Text>
                  <View className="w-8 h-8 rounded-full bg-white ml-2 flex items-center justify-center">
                    <Text className="text-white text-lg">🔥</Text>
                  </View>
                </View>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => router.push("/user/achievements")}>
                <Image
                  source={require("../../assets/icons/ribbon-badge.png")}
                  style={{ width: 28, height: 28 }}
                  tintColor={isDark ? "#F05A2A" : "#FFFFFF"}
                />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        className="flex-1 bg-white dark:bg-dark-bg"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#25253A" : "#ffffff"} />}
      >

        {/* ─── Guest Mode Banner ───────────────────────────────────────── */}
        {isGuest && !guestBannerDismissed && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              backgroundColor: "#F97316",
              paddingHorizontal: 16,
              paddingVertical: 10,
              marginHorizontal: 16,
              marginTop: 12,
              borderRadius: 12,
            }}
          >
            <Text style={{ color: "#fff", fontWeight: "700", fontSize: 13, flex: 1 }}>
              🎓 Sign up to unlock all features
            </Text>
            <TouchableOpacity onPress={() => setGuestBannerDismissed(true)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={{ color: "#fff", fontSize: 18, fontWeight: "900", marginLeft: 8 }}>×</Text>
            </TouchableOpacity>
          </View>
        )}
        {/* ─────────────────────────────────────────────────────────────── */}

        {/* ─── Exam Countdown Banner ───────────────────────────────────── */}
        <View className="px-4 pt-4">
          {examData && timerDisplay ? (
            // ── Exam is set ──────────────────────────────────────────────────
            <LinearGradient
              colors={
                examIsComplete
                  ? ["#4CAF50", "#2E7D32"]
                  : ["#F97316", "#F59E0B"]
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ borderRadius: 14, overflow: "hidden" }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                }}
              >
                {/* Left: icon + exam name */}
                <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 10 }}>
                  {examIsComplete ? (
                    <Text style={{ fontSize: 26 }}>🎓</Text>
                  ) : (
                    <Image
                      source={require("../../assets/icons/sand-clock.png")}
                      style={{ width: 28, height: 28 }}
                      tintColor="#ffffff"
                    />
                  )}
                  <View style={{ flexShrink: 1 }}>
                    <Text
                      style={{
                        color: "#fff",
                        fontWeight: "900",
                        fontSize: 14,
                        letterSpacing: 0.3,
                      }}
                      numberOfLines={1}
                    >
                      {examData.examName}
                    </Text>
                    {examIsComplete ? (
                      <TouchableOpacity onPress={openExamModal}>
                        <Text style={{ color: "#ffffffcc", fontSize: 11, fontWeight: "700" }}>
                          Set new exam →
                        </Text>
                      </TouchableOpacity>
                    ) : (
                      <Text style={{ color: "#ffffffcc", fontSize: 11 }}>Exam</Text>
                    )}
                  </View>
                </View>

                {/* Center-right: countdown value */}
                <View style={{ alignItems: "center", marginHorizontal: 8 }}>
                  <Text
                    style={{
                      color: "#fff",
                      fontWeight: "900",
                      fontSize: examIsComplete ? 20 : 32,
                      lineHeight: examIsComplete ? 24 : 36,
                    }}
                  >
                    {timerDisplay.value}
                  </Text>
                  <Text
                    style={{
                      color: "#ffffffee",
                      fontSize: 10,
                      fontWeight: "800",
                      letterSpacing: 1,
                    }}
                  >
                    {timerDisplay.unit}
                  </Text>
                </View>

                {/* Right: edit button */}
                <TouchableOpacity
                  onPress={openExamModal}
                  style={{
                    backgroundColor: "rgba(0,0,0,0.75)",
                    borderRadius: 20,
                    width: 36,
                    height: 36,
                    alignItems: "center",
                    justifyContent: "center",
                    marginLeft: 6,
                  }}
                >
                  <Image
                    source={require("../../assets/icons/pencil.png")}
                    style={{ width: 18, height: 18 }}
                    tintColor="#ffffff"
                  />
                </TouchableOpacity>
              </View>
            </LinearGradient>
          ) : (
            // ── No exam set — prompt ─────────────────────────────────────────
            <TouchableOpacity onPress={openExamModal} activeOpacity={0.85}>
              <LinearGradient
                colors={["#1F2937", "#374151"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ borderRadius: 14, overflow: "hidden" }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <Text style={{ fontSize: 22 }}>🎯</Text>
                    <View>
                      <Text style={{ color: "#fff", fontWeight: "800", fontSize: 13 }}>
                        Set your exam goal
                      </Text>
                      <Text style={{ color: "#ffffff88", fontSize: 11 }}>
                        Tap to add exam name & date
                      </Text>
                    </View>
                  </View>
                  <Text style={{ color: "#F97316", fontSize: 20, fontWeight: "900" }}>+</Text>
                </View>
              </LinearGradient>
            </TouchableOpacity>
          )}
        </View>
        {/* ─────────────────────────────────────────────────────────────────── */}

        {/* Welcome Section */}
        <View className="px-4 py-4">
          <View className="flex-row justify-center items-center">
            <Text className="text-custom-purple dark:text-gray-50 text-3xl mt-4 font-black">
              Let's Practice Today!
            </Text>
          </View>
        </View>

        <View className="px-4 py-6 flex flex-col gap-4">
          {/* Quiz Time Card */}
          <View className="border border-black dark:border-dark-border rounded-2xl overflow-hidden dark:bg-dark-surface">
            <View className=" w-full h-8 bg-primary"></View>
            <View className=" w-full p-4 flex flex-col items-center gap-4">
              <Image
                source={require("../../assets/icons/quiz.png")}
                style={{ width: 48, height: 48 }}
                tintColor="#FF6B35"
              />
              <View className="flex flex-col items-center gap-1">
                <Text className="text-2xl text-custom-purple dark:text-gray-50 font-black">Daily Speed Challenge</Text>
                <Text className="text-sm text-center text-custom-purple dark:text-gray-300">
                  Test your maths skills with our new interactive quizzes every time you play!
                </Text>
              </View>
              <TouchableOpacity onPress={() => router.push("/user/level-select")} disabled={loading} activeOpacity={0.7}>
                <LinearGradient
                  colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ borderRadius: 8, overflow: "hidden" }}
                >
                  <View className="py-3">
                    <Text className="text-white font-bold text-xl w-72 text-center">Start Quiz</Text>
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>

          {/* Battle with Friends Card */}
          <View className="border border-black dark:border-dark-border rounded-2xl overflow-hidden dark:bg-dark-surface">
            <View className=" w-full h-8 bg-primary"></View>
            <View className=" w-full p-4 flex flex-col items-center gap-4">
              <Image
                source={require("../../assets/icons/swords.png")}
                style={{ width: 48, height: 48 }}
                tintColor="#FF6B35"
              />
              <View className="flex flex-col items-center gap-1">
                <Text className="text-2xl text-custom-purple dark:text-gray-50 font-black">Battle With Friends</Text>
                <Text className="text-sm text-center text-custom-purple dark:text-gray-300">
                  Challenge friends to real-time maths battles!
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  if (isGuest) {
                    setGuestPromptReason("Register to battle with friends");
                    setGuestPromptVisible(true);
                  } else {
                    router.push("/user/multiplayer-mode-selection");
                  }
                }}
                disabled={loading}
                activeOpacity={0.7}
              >
                <LinearGradient
                  colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ borderRadius: 8, overflow: "hidden" }}
                >
                  <View className="py-3 items-center justify-center w-72" style={{ position: "relative" }}>
                    <Text className="text-white font-bold text-xl text-center">Start Battle</Text>
                    {isGuest && (
                      <Ionicons name="lock-closed" size={22} color="#ffffff" style={{ position: "absolute", right: 12 }} />
                    )}
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>

          {/* Practice Mode Card */}
          <View className="border border-black dark:border-dark-border rounded-2xl overflow-hidden dark:bg-dark-surface">
            <View className=" w-full h-8 bg-primary"></View>
            <View className=" w-full p-4 flex flex-col items-center gap-4">
              <Image
                source={require("../../assets/icons/target.png")}
                style={{ width: 48, height: 48 }}
                tintColor="#FF6B35"
              />
              <View className="flex flex-col items-center gap-1">
                <Text className="text-2xl text-custom-purple dark:text-gray-50 font-black">Practice Mode</Text>
                <Text className="text-sm text-center text-custom-purple dark:text-gray-300">
                  Practice and boost your calculation speed
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  if (isGuest) {
                    setGuestPromptReason("Register to access practice mode");
                    setGuestPromptVisible(true);
                  } else {
                    router.push("/user/practice-mode-selection");
                  }
                }}
                disabled={loading}
                activeOpacity={0.7}
              >
                <LinearGradient
                  colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ borderRadius: 8, overflow: "hidden" }}
                >
                  <View className="py-3 items-center justify-center w-72" style={{ position: "relative" }}>
                    <Text className="text-white font-bold text-xl text-center">Start Practice</Text>
                    {isGuest && (
                      <Ionicons name="lock-closed" size={22} color="#ffffff" style={{ position: "absolute", right: 12 }} />
                    )}
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Stats Section */}
        <View className="px-4 pb-4 flex-row justify-around">
          <TouchableOpacity className="items-center" onPress={handleStreakIconPress}>
            <View className="bg-custom-gray dark:bg-dark-surface rounded-full w-16 h-16 flex justify-center items-center mb-2">
              <Text className="text-2xl">🔥</Text>
            </View>
            <Text className="text-sm dark:text-gray-300">Streak</Text>
            <Text className="text-primary text-lg font-bold">{userStreak}</Text>
          </TouchableOpacity>

          <View className="items-center">
            <View className="bg-custom-gray dark:bg-dark-surface rounded-full w-16 h-16 flex justify-center items-center mb-2">
              <Text className="text-2xl">💎</Text>
            </View>
            <Text className="text-sm dark:text-gray-300">High Score</Text>
            <Text className="text-primary text-lg font-bold">{userPoints}</Text>
          </View>

          <View className="items-center">
            <View className="bg-custom-gray dark:bg-dark-surface rounded-full w-16 h-16 flex justify-center items-center mb-2">
              <Text className="text-2xl">👥</Text>
            </View>
            <Text className="text-sm dark:text-gray-300">Referrals</Text>
            <Text className="text-primary text-lg font-bold">{referrals}</Text>
          </View>
        </View>

        {/* Banner Ad */}
        {showAds && (
          <View className="items-center pb-4">
            <BannerAd
              unitId={BANNER_AD_UNIT_ID!}
              size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
              requestOptions={{ requestNonPersonalizedAdsOnly: true }}
            />
          </View>
        )}

        {/* Exit App Confirmation Modal */}
        <Modal visible={showExitDialog} transparent animationType="fade">
          <View className="flex-1 justify-center items-center bg-black/60">
            <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 mx-8 items-center">
              <Text className="text-2xl font-bold text-center mb-4 text-gray-900 dark:text-gray-50">Exit App</Text>
              <Text className="text-gray-600 dark:text-gray-300 text-center mb-6">
                Are you sure you want to quit TezMaths?
              </Text>
              <View className="flex-row gap-4">
                <TouchableOpacity
                  className="bg-gray-200 dark:bg-gray-700 rounded-full px-6 py-3 flex-1"
                  onPress={handleResumeApp}
                >
                  <Text className="text-gray-900 dark:text-gray-50 font-bold text-center">Resume</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="bg-red-500 rounded-full px-6 py-3 flex-1"
                  onPress={handleExitApp}
                >
                  <Text className="text-white font-bold text-center">Quit</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Streak Popup Modal */}
        <Modal visible={showStreakPopup} transparent animationType="fade">
          <View className="flex-1 justify-center items-center bg-black/60">
            <View className="bg-white dark:bg-dark-surface rounded-2xl p-6 mx-8 items-center">
              {streakPopupType === "completion" && streakPopupMessage ? (
                <>
                  <Text className="text-4xl mb-4">🔥</Text>
                  <Text className="text-2xl font-bold text-center mb-2 text-gray-900 dark:text-gray-50">
                    {streakPopupMessage}
                  </Text>
                  <Text className="text-gray-600 dark:text-gray-300 text-center mb-4">
                    Keep it up! Come back tomorrow to maintain your streak.
                  </Text>
                  <TouchableOpacity
                    className="bg-gray-900 dark:bg-gray-50 rounded-full px-6 py-3"
                    onPress={() => { setShowStreakPopup(false); setStreakPopupMessage(""); }}
                  >
                    <Text className="text-white dark:text-gray-900 font-bold">Awesome!</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text className="text-4xl mb-4">🔥</Text>
                  <Text className="text-2xl font-bold text-center mb-2 text-gray-900 dark:text-gray-50">
                    Current Streak: Day {userStreak}
                  </Text>
                  {userStreak === 0 ? (
                    <Text className="text-gray-600 dark:text-gray-300 text-center mb-4">
                      Complete a quiz today to start your streak!
                    </Text>
                  ) : (
                    <Text className="text-gray-600 dark:text-gray-300 text-center mb-4">
                      Great job! Keep playing daily to maintain your streak.
                    </Text>
                  )}
                  <Text className="text-sm text-gray-500 dark:text-gray-400 text-center mb-6">
                    💡 Tip: If you don't play for two consecutive days, your streak will reset to 0.
                  </Text>
                  <TouchableOpacity
                    className="bg-gray-900 dark:bg-gray-50 rounded-full px-6 py-3"
                    onPress={() => setShowStreakPopup(false)}
                  >
                    <Text className="text-white dark:text-gray-900 font-bold">Got it!</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </View>
        </Modal>

      </ScrollView>

      {/* ─── Exam Edit Modal ──────────────────────────────────────────────── */}
      <Modal visible={showExamModal} transparent animationType="slide">
        <View
          style={{
            flex: 1,
            justifyContent: "flex-end",
            backgroundColor: "rgba(0,0,0,0.5)",
          }}
        >
          <View
            style={{
              backgroundColor: isDark ? "#25253A" : "#fff",
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 24,
              paddingBottom: 40,
            }}
          >
            {/* Modal Header */}
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <Text style={{ fontSize: 20, fontWeight: "900", color: isDark ? "#F9FAFB" : "#1F2937" }}>
                {examData ? "Edit Exam Goal" : "Set Exam Goal"}
              </Text>
              <TouchableOpacity onPress={() => setShowExamModal(false)}>
                <Text style={{ fontSize: 22, color: isDark ? "#9CA3AF" : "#6B7280" }}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Exam Name Input */}
            <Text style={{ fontSize: 13, fontWeight: "700", color: isDark ? "#D1D5DB" : "#374151", marginBottom: 6 }}>
              Exam Name
            </Text>
            <TextInput
              value={examNameInput}
              onChangeText={setExamNameInput}
              placeholder="e.g. SBI Clerk Prelims"
              placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
              style={{
                borderWidth: 1.5,
                borderColor: isDark ? "#374151" : "#E5E7EB",
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: 15,
                color: isDark ? "#F9FAFB" : "#111827",
                marginBottom: 16,
                backgroundColor: isDark ? "#1A1A2E" : "#F9FAFB",
              }}
            />

            {/* Exam Date Input */}
            <Text style={{ fontSize: 13, fontWeight: "700", color: isDark ? "#D1D5DB" : "#374151", marginBottom: 6 }}>
              Exam Date
            </Text>
            <TextInput
              value={examDateInput}
              onChangeText={(text) => {
                // 1. Strip everything except digits
                const digits = text.replace(/\D/g, '');

                // 2. Rebuild with slashes at correct positions
                //    DD = digits[0..1], MM = digits[2..3], YYYY = digits[4..7]
                let formatted = digits.slice(0, 2);                           // DD (max 2)
                if (digits.length > 2)
                  formatted += '/' + digits.slice(2, 4);                     // DD/MM
                if (digits.length > 4)
                  formatted += '/' + digits.slice(4, 8);                     // DD/MM/YYYY

                setExamDateInput(formatted);
              }}
              placeholder="DD/MM/YYYY"
              placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
              keyboardType="number-pad"
              maxLength={10}
              style={{
                borderWidth: 1.5,
                borderColor: isDark ? "#374151" : "#E5E7EB",
                borderRadius: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                fontSize: 15,
                color: isDark ? "#F9FAFB" : "#111827",
                marginBottom: 6,
                backgroundColor: isDark ? "#1A1A2E" : "#F9FAFB",
              }}
            />
            {/* Hint + live validation feedback */}
            {examDateInput.length === 10 && !parseDateInput(examDateInput) ? (
              (() => {
                const parts = examDateInput.split('/');
                const year = parseInt(parts[2] || '', 10);
                const today = new Date(); today.setHours(0, 0, 0, 0);
                const testStr = `${parts[2]}-${parts[1]?.padStart(2, '0')}-${parts[0]?.padStart(2, '0')}`;
                const d = new Date(testStr);
                let msg = 'Invalid date';
                if (!isNaN(d.getTime()) && d < today) msg = 'Date cannot be in the past';
                else if (year > 2040) msg = 'Year cannot exceed 2040';
                else if (year < 2024) msg = 'Year must be 2024 or later';
                return (
                  <Text style={{ fontSize: 11, color: '#EF4444', marginBottom: 24 }}>
                    ⚠ {msg}
                  </Text>
                );
              })()
            ) : (
              <Text style={{ fontSize: 11, color: '#9CA3AF', marginBottom: 24 }}>
                Format: DD/MM/YYYY (e.g. 15/06/2026)
              </Text>
            )}

            {/* Save Button */}
            <TouchableOpacity
              onPress={handleSaveExam}
              style={{
                backgroundColor: "#F97316",
                borderRadius: 14,
                paddingVertical: 14,
                alignItems: "center",
                marginBottom: 12,
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "900", fontSize: 16 }}>
                Save Exam Goal
              </Text>
            </TouchableOpacity>

            {/* Clear button — only shown when exam is already set */}
            {examData && (
              <TouchableOpacity
                onPress={() => {
                  Alert.alert(
                    "Remove Exam",
                    "Remove this exam goal?",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Remove",
                        style: "destructive",
                        onPress: () => {
                          clearExamData();
                          setShowExamModal(false);
                        },
                      },
                    ]
                  );
                }}
                style={{
                  borderWidth: 1.5,
                  borderColor: "#EF4444",
                  borderRadius: 14,
                  paddingVertical: 13,
                  alignItems: "center",
                }}
              >
                <Text style={{ color: "#EF4444", fontWeight: "800", fontSize: 15 }}>
                  Remove Exam Goal
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
      {/* ──────────────────────────────────────────────────────────────────────── */}

      {/* Guest Registration Prompt Modal */}
      <RegistrationPromptModal
        visible={guestPromptVisible}
        onClose={() => setGuestPromptVisible(false)}
        onRegister={() => {
          setGuestPromptVisible(false);
          router.push("/signup");
        }}
        reason={guestPromptReason}
      />

    </View>
  );
}
