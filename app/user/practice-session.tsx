import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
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
  StatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { Circle } from "react-native-svg";
import SoundManager from "../../components/soundManager";
import { auth } from "../../firebase/firebaseConfig";
import { updateUserStreak } from "../../utils/streakManager";
import { useAds } from "../../utils/adContext";
import GameOverAdPopup from "../../components/gameOverAdPopup";
import { useTheme } from "../../contexts/ThemeContext";
import { markUserPlayedMode } from "../../utils/uniquePlayerTracker";
import { getPracticeStats, savePracticeSession } from "../../utils/practiceProgressService";
import { DEFAULT_DIFFICULTY, DEFAULT_MAX_QUESTIONS, Difficulty, getDifficultyLabel, isDifficulty } from "../../utils/practiceDifficulty";
import { getCachedMaxQuestions } from "../../utils/practiceTopicCache";
import { loadPracticeQuestions, PlayableQuestion } from "../../utils/practiceQuestions";

const shuffleArray = <T,>(array: T[]): T[] => {
  const a = [...array];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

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
  const { topicId, topicName, topicSymbol, duration, difficulty: difficultyParam, reload } = params as {
    topicId: string; topicName: string; topicSymbol: string;
    duration: string; difficulty?: string; reload?: string;
  };

  const { showAds } = useAds();

  const durationInMinutes = parseInt(duration);
  const difficulty: Difficulty = isDifficulty(difficultyParam) ? difficultyParam : DEFAULT_DIFFICULTY;
  const durationInSeconds = durationInMinutes * 60;

  const [questions, setQuestions] = useState<PlayableQuestion[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [userAnswer, setUserAnswer] = useState("");
  const [score, setScore] = useState(0);
  const [bestQuestionsAttempted, setBestQuestionsAttempted] = useState(0);
  const [sessionQuestionsOffset, setSessionQuestionsOffset] = useState(0);
  const [correctAnswers, setCorrectAnswers] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(durationInSeconds);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [showNumberPad, setShowNumberPad] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isQuizActive, setIsQuizActive] = useState(false);
  const [wrongSelection, setWrongSelection] = useState<number | null>(null);
  // Every question available for this topic and difficulty.
  const questionPoolRef = useRef<PlayableQuestion[]>([]);
  // Questions per round, set by the admin; a new round starts until the timer ends.
  const roundSizeRef = useRef(DEFAULT_MAX_QUESTIONS);
  // Questions already shown, so the next rounds prefer unseen ones.
  const usedQuestionIdsRef = useRef<Set<string>>(new Set());

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const questionStartTimeRef = useRef<number>(Date.now());
  const timerAnimationRef = useRef(new Animated.Value(1));
  const [timerKey, setTimerKey] = useState(0);
  const [showGameOverModal, setShowGameOverModal] = useState(false);
  const [pendingResultParams, setPendingResultParams] = useState<Record<string, string> | null>(null);

  const [reviveCount, setReviveCount] = useState(0);
  const [maxRevives, setMaxRevives] = useState(1);

  const inputRef = useRef<TextInput>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const backgroundTimestampRef = useRef<number | null>(null);
  const remainingTimeRef = useRef<number>(durationInSeconds);

  const scoreRef = useRef(0);
  const correctAnswersRef = useRef(0);
  const sessionQuestionsAttemptedRef = useRef<number>(0);
  const currentQuestionIndexRef = useRef(0);

  const isQuizActiveRef = useRef(false);

  const isFinishingRef = useRef(false);
  // Let the timers and the back button use the current game, not the one open when they were created.
  const finishSessionRef = useRef<() => void>(() => { });
  const handleBackPressRef = useRef<() => void>(() => { });

  const isSwitchingRef = useRef(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const loadingRef = useRef(true);
  const isSubmittingRef = useRef(false);

  useEffect(() => { loadingRef.current = loading; }, [loading]);
  useEffect(() => { scoreRef.current = score; }, [score]);
  useEffect(() => { correctAnswersRef.current = correctAnswers; }, [correctAnswers]);
  useEffect(() => { currentQuestionIndexRef.current = currentQuestionIndex; }, [currentQuestionIndex]);


  useEffect(() => { isQuizActiveRef.current = isQuizActive; }, [isQuizActive]);

  useEffect(() => {
    if (!reload) return;
    if (timerRef.current) clearInterval(timerRef.current);
    setCurrentQuestionIndex(0);
    setUserAnswer("");
    setScore(0);
    setCorrectAnswers(0);
    setReviveCount(0);
    setTimeRemaining(durationInSeconds);
    timerAnimationRef.current.setValue(1);
    setIsQuizActive(false);
    setIsProcessing(false);
    scoreRef.current = 0;
    correctAnswersRef.current = 0;
    currentQuestionIndexRef.current = 0;
    isFinishingRef.current = false;
    isQuizActiveRef.current = false;
    remainingTimeRef.current = durationInSeconds;
    sessionQuestionsAttemptedRef.current = 0;
    setSessionQuestionsOffset(0);
    setBestQuestionsAttempted(0);
    isSubmittingRef.current = false;
    setLoading(true);
    loadQuestions();
  }, [reload]);

  const resumeTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);

    const currentTimeLeft = remainingTimeRef.current;

    if (currentTimeLeft <= 0) {
      finishSessionRef.current();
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
          finishSessionRef.current();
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
      await loadReviveSettings();
      // With a reload param, the reload effect loads the questions instead.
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
          // The reload effect already set the remaining time.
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
            finishSessionRef.current();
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
      handleBackPressRef.current();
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
    // Nothing to resume on the message screen.
    if (!loading && questions.length === 0) {
      goToSelection();
      return true;
    }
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
          goToSelection();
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

  const loadBestQuestionsAttempted = async (uid: string) => {
    const stats = await getPracticeStats(uid, topicId);
    if (stats) setBestQuestionsAttempted(stats.bestQuestionsAttempted);
  };

  const loadQuestions = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;

      // Not awaited, so the questions never wait for the stats.
      loadBestQuestionsAttempted(user.uid);
      roundSizeRef.current = await getCachedMaxQuestions(topicId, difficulty);

      const pool = await loadPracticeQuestions(topicId, difficulty);
      if (pool && pool.length > 0) markUserPlayedMode("practice", user.uid);

      setLoadFailed(pool === null);
      questionPoolRef.current = pool ?? [];
      usedQuestionIdsRef.current = new Set();
      setQuestions(pickRound());
      questionStartTimeRef.current = Date.now();
    } catch (error) {
      console.error("Error loading questions:", error);
      setLoadFailed(true);
      setQuestions([]);
    } finally {
      setLoading(false);
    }
  };

  const retryLoading = () => {
    // Time spent on the message screen must not shorten the game.
    remainingTimeRef.current = durationInSeconds;
    setTimeRemaining(durationInSeconds);
    setLoading(true);
    loadQuestions();
  };

  const goToSelection = () => {
    router.replace({
      pathname: '/user/practice-time-level-selection',
      params: { topicId, topicName, topicSymbol },
    });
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
          finishSessionRef.current();
          return 0;
        }
        const newTime = prev - 1;
        remainingTimeRef.current = newTime;
        return newTime;
      });
    }, 1000) as unknown as NodeJS.Timeout;
  };

  const handleInputChange = (text: string) => {
    if (!isQuizActive || isProcessing || isSubmittingRef.current) return;
    setUserAnswer(text);

    if (text.trim() !== "") {
      const userAnswerNum = Number(text.trim());
      const correctAnswer = Number(questions[currentQuestionIndex]?.answer);
      if (!isNaN(userAnswerNum) && userAnswerNum === correctAnswer) {
        isSubmittingRef.current = true;
        handleSubmit(true);
      }
    }
  };

  const handleManualSubmit = () => {
    if (!userAnswer.trim() || isProcessing || !isQuizActive) return;
    const userAnswerNum = Number(userAnswer.trim());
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
          startNextRound();
        }
      }, 200);
    } else {
      SoundManager.playSound("wrongAnswerSoundEffect").catch(console.error);
      isSubmittingRef.current = false;
      setUserAnswer("");
      setIsProcessing(false);
    }
  };

  // Picks one round of questions, unseen ones first.
  const pickRound = (): PlayableQuestion[] => {
    const pool = questionPoolRef.current;
    const used = usedQuestionIdsRef.current;
    const size = Math.min(roundSizeRef.current, pool.length);
    let fresh = shuffleArray(pool.filter((q) => !used.has(q.id)));
    if (fresh.length === 0) {
      // Every question has been shown, so start the cycle again.
      used.clear();
      fresh = shuffleArray(pool);
    }
    const round = fresh.slice(0, size);
    if (round.length < size) {
      const ids = new Set(round.map((q) => q.id));
      round.push(...shuffleArray(pool.filter((q) => !ids.has(q.id))).slice(0, size - round.length));
    }
    round.forEach((q) => used.add(q.id));
    return round;
  };

  // Resets the round counter while the session total keeps counting.
  const startNextRound = () => {
    const finishedCount = currentQuestionIndexRef.current + 1;
    sessionQuestionsAttemptedRef.current += finishedCount;
    setSessionQuestionsOffset(sessionQuestionsAttemptedRef.current);
    const lastId = questions[questions.length - 1]?.id;
    const round = pickRound();
    if (round.length > 1 && round[0].id === lastId) {
      // Avoid showing the same question twice in a row.
      [round[0], round[1]] = [round[1], round[0]];
    }
    setQuestions(round);
    currentQuestionIndexRef.current = 0;
    setCurrentQuestionIndex(0);
    isSubmittingRef.current = false;
    setUserAnswer("");
    setIsProcessing(false);
    questionStartTimeRef.current = Date.now();
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    setTimeout(() => {
      if (!showNumberPad) inputRef.current?.focus();
    }, 150);
  };

  const finishSession = async () => {
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;

    try {
      if (timerRef.current) clearInterval(timerRef.current);
      setIsQuizActive(false);
      isQuizActiveRef.current = false;

      const user = auth.currentUser;
      if (!user) return;

      const sessionScore = scoreRef.current;
      const sessionCorrectAnswers = correctAnswersRef.current;
      const timeSpent = durationInSeconds - remainingTimeRef.current;
      const roundQuestionsAttempted = currentQuestionIndexRef.current + 1;
      const totalSessionQuestions = sessionQuestionsAttemptedRef.current + roundQuestionsAttempted;

      updateUserStreak()
        .then((streakResult) => {
          if (streakResult.success && !streakResult.alreadyPlayedToday) {
            AsyncStorage.setItem("showStreakPopup", "true");
          }
        })
        .catch(console.error);

      const { stats, isNewBestScore } = await savePracticeSession(user.uid, topicId, topicName, {
        score: sessionScore,
        questionsAttempted: totalSessionQuestions,
        correctAnswers: sessionCorrectAnswers,
        timeSpent,
      });

      markUserPlayedMode("practice", user.uid);

      setPendingResultParams({
        topicId,
        topicName,
        topicSymbol,
        score: sessionScore.toString(),
        bestScore: stats ? stats.bestScore.toString() : "",
        isNewBestScore: isNewBestScore.toString(),
        timeSpent: timeSpent.toString(),
        correctAnswers: sessionCorrectAnswers.toString(),
        questionsAttempted: totalSessionQuestions.toString(),
        totalQuestions: questions.length.toString(),
        difficulty,
      });
      setShowGameOverModal(true);

    } catch (error) {
      console.error("Error finishing session:", error);
      isFinishingRef.current = false;
      Alert.alert("Error", "Failed to save progress");
    }
  };

  useEffect(() => {
    finishSessionRef.current = finishSession;
    handleBackPressRef.current = handleBackPress;
  });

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

  const attemptedCount = sessionQuestionsOffset + currentQuestionIndex;
  // Rises live as soon as the player passes the saved best.
  const liveBestAttempted = Math.max(bestQuestionsAttempted, attemptedCount);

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

  // Show loading state while questions are being fetched
  if (loading) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center">
        <ActivityIndicator size="large" color="#F97316" />
        <Text className="text-gray-600 dark:text-gray-300 mt-3">Loading questions...</Text>
      </View>
    );
  }

  if (questions.length === 0) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center px-8">
        <Ionicons name={loadFailed ? "cloud-offline-outline" : "file-tray-outline"} size={72} color="#F97316" />
        <Text className="w-full text-xl font-black text-center text-text-primary dark:text-dark-text-primary mt-4">
          {loadFailed ? "Couldn't Load Questions" : "No Questions Available"}
        </Text>
        <Text className="w-full text-base text-center text-gray-600 dark:text-gray-300 mt-2 mb-6">
          {loadFailed
            ? "Please check your internet connection and try again."
            : `There are no questions for ${topicName?.trim()} • ${getDifficultyLabel(difficulty)} yet. Please try another difficulty or topic.`}
        </Text>
        {loadFailed && (
          <TouchableOpacity onPress={retryLoading} className="w-full bg-primary rounded-xl py-3 mb-3">
            <Text className="text-white text-center text-base font-bold">Try Again</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={goToSelection}
          className={`w-full rounded-xl py-3 border border-primary ${loadFailed ? "" : "bg-primary"}`}
        >
          <Text className={`text-center text-base font-bold ${loadFailed ? "text-primary" : "text-white"}`}>Go Back</Text>
        </TouchableOpacity>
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
                  {getDifficultyLabel(difficulty)}
                </Text>
              </View>
            </View>

            <View className="flex-row items-center gap-2">
              <View className="bg-white/20 px-3 py-1 rounded-full">
                <Text className="text-white text-sm font-black">
                  {attemptedCount} Attempted
                </Text>
              </View>
              <View className="bg-yellow-500 px-3 py-1 rounded-full">
                <Text className="text-white text-sm font-black">
                  {liveBestAttempted} Best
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
                keyboardType="decimal-pad"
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
        title="Game Over!"
        subtitle="What would you like to do?"
        icon="gamepad"
        iconColor="#FF5A1F"
      />
    </>
  );
}
