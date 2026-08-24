import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { off, onValue, ref } from "firebase/database";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    Animated,
    BackHandler,
    Image,
    ScrollView,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import Svg, { Circle } from "react-native-svg";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { battleManager, isRoomBlocked } from "../../utils/battleManager";
import { getRoomQuestions, safeGet } from "../../utils/firebaseService";
import { subscribeToRoom, getRoomQuestions as getFirestoreRoomQuestions } from "../../utils/firestoreService";
import LeaveConfirmationModal from "@/components/LeaveConfirmationModal";
import { adService } from "@/utils/adService";
import { useAds } from "@/utils/adContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useLocalBattle } from "../../hooks/useLocalBattle";
import { persistResults } from "../../utils/scoreWriter";

// Type definitions
interface Player {
    id?: string;
    username?: string;
    name?: string;
    avatar: number | string;
    score?: number;
    winner?: boolean;
    points?: number;
    consecutiveCorrect?: number;
    connected?: boolean;
    answer?: string;
}

interface Question {
    question: string;
    correctAnswer: string;
    points?: number;
}

interface RoomData {
    status: string;
    currentQuestion: number;
    totalQuestions: number;
    questionStartedAt: number;
    questionTimeLimit?: number;
    questionTransition?: boolean;
    nextQuestionStartTime?: number;
    hostId: string;
    currentLevel?: number;
    players?: { [key: string]: Player };
    questions?: Question[];
    currentWinner?: string;
    gameEndReason?: string;
    results?: any[];
    matchmakingRoom?: any[];
}

const avatarImages = (avatar: number | string) => {
    const avatarNumber =
        typeof avatar === "number" ? avatar : parseInt(avatar as string) || 0;
    switch (avatarNumber) {
        case 0:
            return require("../../assets/avatars/avatar1.jpg");
        case 1:
            return require("../../assets/avatars/avatar2.jpg");
        case 2:
            return require("../../assets/avatars/avatar3.jpg");
        case 3:
            return require("../../assets/avatars/avatar4.jpg");
        case 4:
            return require("../../assets/avatars/avatar5.jpg");
        case 5:
            return require("../../assets/avatars/avatar6.jpg");
        default:
            return require("../../assets/avatars/avatar1.jpg");
    }
};

const CircularProgress = ({
    size,
    progress,
    strokeWidth,
    color,
    text,
    trackColor = "#e0e0e0",
}: {
    size: number;
    progress: number;
    strokeWidth: number;
    color: string;
    text?: string;
    trackColor?: string;
}) => {
    const radius = (size - strokeWidth) / 2;
    const circumference = radius * 2 * Math.PI;
    const strokeDashoffset = circumference * (1 - progress);

    return (
        <View style={{ position: "relative", width: size, height: size }}>
            <Svg width={size} height={size}>
                <Circle
                    stroke={trackColor}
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
};

export default function BattleScreen() {
    const { roomId, battleMode: paramBattleMode, isHost: paramIsHost } = useLocalSearchParams();
    const { showAds } = useAds();
    const { isDark } = useTheme();
    const [roomData, setRoomData] = useState<RoomData | null>(null);
    const [timeLeft, setTimeLeft] = useState(15);
    const [userAnswer, setUserAnswer] = useState("");
    const [feedback, setFeedback] = useState("");
    const [isAnswered, setIsAnswered] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const timerAnimation = useRef(new Animated.Value(1)).current;
    const userId = auth.currentUser?.uid;
    const submitTimeoutRef = useRef<number | null>(null);
    const timeExpiryHandled = useRef(false);
    const [userData, setUserData] = useState({ avatar: 0 });
    const [networkError, setNetworkError] = useState(false);
    const [battleQuestions, setBattleQuestions] = useState<Question[]>([]);
    const questionsLoadedRef = useRef(false);

    const [showBetterLuckMessage, setShowBetterLuckMessage] = useState(false);
    const [betterLuckCountdown, setBetterLuckCountdown] = useState(0);

    const [showNextQuestionCountdown, setShowNextQuestionCountdown] =
        useState(false);
    const [countdownValue, setCountdownValue] = useState(0);

    const timerRef = useRef(null);
    const [backHandlerActive, setBackHandlerActive] = useState(false);
    const [isLeaving, setIsLeaving] = useState(false);

    const [showLeaveModal, setShowLeaveModal] = useState(false);

    const [serverOffset, setServerOffset] = useState<number | null>(null);

    // Track if this is a fresh battle start
    const battleInitialized = useRef(false)
    const currentRoomId = useRef(roomId)
    const adNavigationStarted = useRef(false)
    const roomUnsubscribeRef = useRef<(() => void) | null>(null);

    // Guard against setState after unmount
    const isMounted = useRef(true);
    // Track all loose setTimeout IDs for cleanup
    const pendingTimeouts = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

    // Simplified timer management
    const timerManager = useRef({
        mainTimer: null,
        transitionTimer: null,
        questionTimer: null,
    });

    /** Safe setTimeout that auto-clears on unmount and skips callback if unmounted */
    const safeTimeout = useCallback((callback: () => void, delay: number): ReturnType<typeof setTimeout> => {
        const id = setTimeout(() => {
            pendingTimeouts.current.delete(id);
            if (isMounted.current) callback();
        }, delay);
        pendingTimeouts.current.add(id);
        return id;
    }, []);

    // Determine if this is a bot battle (client-side engine) or human battle (Firebase)
    const opponentUserId = useMemo(() => {
        if (!roomData?.players || !userId) return undefined;
        const playerIds = Object.keys(roomData.players);
        return playerIds.find((id) => id !== userId);
    }, [roomData?.players, userId]);

    const isBotBattle = useMemo(() => {
        return paramBattleMode === 'computer' ||
            (opponentUserId?.startsWith('cpu_') ?? false);
    }, [paramBattleMode, opponentUserId]);

    // ─── Local Battle Hook (bot battles only) ────────────────────────────────
    // Call the hook unconditionally (rules of hooks) but only use its output when isBotBattle
    const hostUsername = (userData as any)?.username || (userData as any)?.name || '';
    const localBattleConfig = useMemo(() => ({
        hostPlayer: {
            name: hostUsername || 'Player',
            username: hostUsername || 'Player',
            avatar: userData?.avatar || 0,
            userId: userId || '',
            connected: true,
            isHost: true,
        },
    }), [userId, userData, hostUsername]);

    const localBattle = useLocalBattle(
        isBotBattle && !!userId && !!hostUsername
            ? { ...localBattleConfig, enabled: true }
            : { hostPlayer: { name: '', username: '', avatar: 0, userId: '', connected: false, isHost: false }, enabled: false }
    );

    // ─── Map LocalBattleEngine state to the same variables the UI uses ───────
    // When isBotBattle is true and the engine has state, override roomData and battleQuestions
    // so the rendering code works identically for both paths.
    useEffect(() => {
        if (!isBotBattle || !localBattle.battleState) return;

        // Map BattleState to the RoomData shape the UI expects
        const bs = localBattle.battleState;

        // ─── DEBUG: Confirm local engine is driving the UI ───────────────────
        if (bs.currentQuestion === 0 && !bs.currentWinner) {
            console.log('🟢 [LocalBattle] Engine active — ZERO Firebase reads during gameplay');
            console.log(`   Host: ${bs.players[bs.hostId]?.username}, Opponent: ${Object.values(bs.players).find(p => p.isComputer)?.name}`);
            console.log(`   Questions: ${bs.totalQuestions}, Status: ${bs.status}`);
        }

        const mappedRoomData: RoomData = {
            status: bs.status,
            currentQuestion: bs.currentQuestion,
            totalQuestions: bs.totalQuestions,
            questionStartedAt: bs.questionStartedAt,
            questionTimeLimit: bs.questionTimeLimit,
            questionTransition: bs.questionTransition,
            nextQuestionStartTime: bs.nextQuestionStartTime ?? undefined,
            hostId: bs.hostId,
            currentLevel: bs.currentLevel,
            players: bs.players,
            currentWinner: bs.currentWinner ?? undefined,
            gameEndReason: bs.gameEndReason ?? undefined,
            results: bs.results,
        };

        setRoomData(mappedRoomData);

        // Map current question to battleQuestions array for the UI
        // The engine holds all questions internally; we expose them via currentQuestion
        if (localBattle.currentQuestion) {
            // Build a questions array that always has the current question at the right index
            // For bot battles we keep a single-source-of-truth from the engine's state
            setBattleQuestions((prev) => {
                const arr = [...prev];
                arr[bs.currentQuestion] = localBattle.currentQuestion!;
                return arr;
            });
        }
    }, [isBotBattle, localBattle.battleState, localBattle.currentQuestion]);

    // For bot battles, also set serverOffset to 0 (no server time needed)
    useEffect(() => {
        if (isBotBattle && serverOffset === null) {
            setServerOffset(0);
        }
    }, [isBotBattle, serverOffset]);

    // ─── Bot Battle End: persist score and navigate to results ────────────────
    useEffect(() => {
        if (!isBotBattle) return;
        if (!localBattle.battleState) return;
        if (localBattle.battleState.status !== 'finished') return;
        if (navigationInProgress.current) return;

        navigationInProgress.current = true;
        setIsLeaving(true);
        cleanupTimers();

        const bs = localBattle.battleState;
        const playerArray = bs.results || calculatePlayerScores(bs.players || {});
        const hostScore = bs.players?.[userId!]?.score || 0;

        // Fire-and-forget: persist the score to Firebase
        if (userId && hostScore > 0) {
            persistResults(userId, hostScore).catch((err) =>
                console.error('[BotBattle] persistResults error:', err)
            );
        }

        // Navigate to results in the same format the results screen expects
        navigateToResultsWithAd({
            roomId: (roomId as string) || 'bot-battle',
            players: JSON.stringify(playerArray),
            totalQuestions: bs.totalQuestions?.toString() || '25',
            currentUserId: userId!,
            endReason: bs.gameEndReason || 'game_completed',
            battleMode: (paramBattleMode as string) || 'computer',
            isHost: 'true',
        });
    }, [isBotBattle, localBattle.battleState?.status]);

    useEffect(() => {
        const checkBlockedRoom = async () => {
            const rid = normalizeRoomId(roomId);
            let blockedRooms = [];
            try {
                blockedRooms = JSON.parse(
                    (await AsyncStorage.getItem("blockedRooms")) || "[]"
                );
            } catch (e) { }
            if (blockedRooms.includes(rid)) {
                router.replace("/user/home");
            }
        };
        checkBlockedRoom();
    }, [roomId]);

    // One-shot read — serverTimeOffset only needs to be fetched once at mount.
    // Using onValue here was a bug: it leaked because off() received the unsubscribe
    // fn instead of the handler, and fired repeatedly on every reconnect.
    // Skip for bot battles — no server time needed, we use local timestamps.
    useEffect(() => {
        if (isBotBattle) return;
        const { get: fbGet } = require("firebase/database");
        fbGet(ref(database, ".info/serverTimeOffset"))
            .then((snapshot: any) => {
                setServerOffset(snapshot.val() ?? 0);
            })
            .catch(() => { setServerOffset(0); }); // default to 0 on failure so timer still runs
    }, [isBotBattle]);

    const cleanupTimers = useCallback(() => {
        Object.values(timerManager.current).forEach((timer) => {
            if (timer) {
                clearInterval(timer);
                clearTimeout(timer);
            }
        });
        timerManager.current = {
            mainTimer: null,
            transitionTimer: null,
            questionTimer: null,
        };

        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (submitTimeoutRef.current) {
            clearTimeout(submitTimeoutRef.current);
            submitTimeoutRef.current = null;
        }

        // Clear all tracked loose timeouts
        for (const id of pendingTimeouts.current) {
            clearTimeout(id);
        }
        pendingTimeouts.current.clear();
    }, []);

    const clearBattleState = useCallback(async () => {

        // Clear all timers first
        cleanupTimers();

        // Reset all state variables
        setRoomData(null);
        setTimeLeft(15);
        setUserAnswer("");
        setFeedback("");
        setIsAnswered(false);
        setIsProcessing(false);
        setNetworkError(false);
        setBattleQuestions([]);
        setShowBetterLuckMessage(false);
        setBetterLuckCountdown(0);
        setShowNextQuestionCountdown(false);
        setCountdownValue(0);
        setBackHandlerActive(false);
        setIsLeaving(false);
        setShowLeaveModal(false);

        // Reset refs
        timeExpiryHandled.current = false;
        battleInitialized.current = false;
        questionsLoadedRef.current = false;
        otherWinnerAnnouncedRef.current = false;
        adNavigationStarted.current = false;

        // Clear cached data
        try {
            await AsyncStorage.multiRemove([
                "currentBattleId",
                "battleState",
                "battleResults",
                "lastBattleScore",
                "battleProgress",
            ]);
        } catch (error) {
            console.error("Error clearing battle cache:", error);
        }

        if (roomUnsubscribeRef.current) {
            roomUnsubscribeRef.current();
            roomUnsubscribeRef.current = null;
        }
    }, [cleanupTimers]);

    // ─── Ad Navigation Helper ──────────────────────────────────────────────────

    const navigateToResultsWithAd = useCallback(async (params: Record<string, string>) => {
        if (adNavigationStarted.current) return;
        adNavigationStarted.current = true;

        const doNavigate = () => {
            router.replace({ pathname: '/user/battle-results', params });
        };

        if (showAds) {
            // Free user — navigate directly, no interstitial
            // Use raw setTimeout (not safeTimeout) because isMounted may already be false
            // when isLeaving is set before this fires
            setTimeout(doNavigate, 100);
            return;
        }

        // Subscriber path: show interstitial, with a 5-second hard fallback
        // in case the ad service never fires onAdClosed / onAdError.
        let navigated = false;
        const fallback = safeTimeout(() => {
            if (!navigated) { navigated = true; doNavigate(); }
        }, 5000);

        try {
            await adService.showInterstitialAd({
                onAdClosed: () => {
                    if (!navigated) { navigated = true; clearTimeout(fallback); pendingTimeouts.current.delete(fallback); safeTimeout(doNavigate, 400); }
                },
                onAdError: () => {
                    if (!navigated) { navigated = true; clearTimeout(fallback); pendingTimeouts.current.delete(fallback); doNavigate(); }
                },
            });
        } catch {
            if (!navigated) { navigated = true; clearTimeout(fallback); pendingTimeouts.current.delete(fallback); doNavigate(); }
        }
    }, [showAds, safeTimeout]);

    const handleTimeExpiry = useCallback(() => {
        // For bot battles, the LocalBattleEngine handles time expiry internally
        // via its own timer — just show the "Better Luck" message for UI feedback
        if (isBotBattle) {
            if (!roomData?.questionTransition) {
                setShowBetterLuckMessage(true);
                setBetterLuckCountdown(1);

                const countdownInterval = setInterval(() => {
                    setBetterLuckCountdown((prev) => {
                        if (prev <= 1) {
                            clearInterval(countdownInterval);
                            setShowBetterLuckMessage(false);
                            return 0;
                        }
                        return prev - 1;
                    });
                }, 1000);

                timerManager.current.transitionTimer = countdownInterval;
            }
            return;
        }

        // Human battle path: host drives the transition via Firebase
        if (roomData?.hostId === userId && !roomData.questionTransition) {
            setShowBetterLuckMessage(true);
            setBetterLuckCountdown(1);

            const countdownInterval = setInterval(() => {
                setBetterLuckCountdown((prev) => {
                    if (prev <= 1) {
                        clearInterval(countdownInterval);
                        setShowBetterLuckMessage(false);
                        battleManager.startQuestionTransition(roomId as string, 1000).catch(console.error);
                        return 0;
                    }
                    return prev - 1;
                });
            }, 1000);

            timerManager.current.transitionTimer = countdownInterval;
        }
    }, [roomData?.hostId, roomData?.questionTransition, userId, roomId, isBotBattle]);

    useEffect(() => {
        if (roomId !== currentRoomId.current) {
            currentRoomId.current = roomId;
            // Make this non-blocking
            clearBattleState().catch(console.error);
        }
    }, [roomId, clearBattleState]);

    useEffect(() => {
        const initializeBattle = () => {
            if (!battleInitialized.current && roomId) {
                // Clear everything first (NON-BLOCKING)
                clearBattleState().catch(console.error);

                // Reset navigation and state flags — explicitly reset navigationInProgress
                // so a stale true from a previous session never blocks results navigation
                navigationInProgress.current = false;
                setIsLeaving(false);
                setBackHandlerActive(false);
                setShowLeaveModal(false);

                // Mark as initialized IMMEDIATELY
                battleInitialized.current = true;
            }
        };

        initializeBattle();
    }, [roomId, clearBattleState]);

    useEffect(() => {
        const loadUserData = async () => {
            try {
                const cachedData = await AsyncStorage.getItem("userData");
                if (cachedData) {
                    const data = JSON.parse(cachedData);
                    setUserData(data);
                }
            } catch (error) {
                console.error("Error loading user data:", error);
            }
        };
        loadUserData();
    }, []);

    // Load battle questions from separate roomQuestions node (with fallback)
    // Skip for bot battles — QuizQuestionProvider sources questions locally
    useEffect(() => {
        if (!roomId || questionsLoadedRef.current || isBotBattle) return;

        const loadBattleQuestions = async () => {
            try {
                // Human battles: load from Firestore roomQuestions collection
                const { questions } = await getFirestoreRoomQuestions(roomId as string);
                if (questions && questions.length > 0) {
                    setBattleQuestions(questions);
                    questionsLoadedRef.current = true;
                    return;
                }

                // Fallback for rooms created before migration: RTDB roomQuestions/{roomId}
                const { data, exists } = await getRoomQuestions(roomId as string);
                if (exists && data) {
                    setBattleQuestions(Object.values(data));
                    questionsLoadedRef.current = true;
                    return;
                }

                // Last fallback: rooms/{roomId}/questions in RTDB
                const { data: roomQuestionsData } = await safeGet(ref(database, `rooms/${roomId}/questions`));
                if (roomQuestionsData) {
                    setBattleQuestions(Object.values(roomQuestionsData));
                }
                questionsLoadedRef.current = true;
            } catch (error) {
                console.error("Error loading battle questions:", error);
            }
        };

        loadBattleQuestions();
    }, [roomId]);

    useEffect(() => {
        if (
            timeLeft === 0 &&
            !roomData?.questionTransition &&
            !roomData?.currentWinner &&
            !showBetterLuckMessage
        ) {
            handleTimeExpiry();
        }
    }, [timeLeft, roomData?.questionTransition, roomData?.currentWinner, showBetterLuckMessage, handleTimeExpiry]);

    useEffect(() => {
        if (roomData?.currentQuestion !== undefined) {
            setUserAnswer("");
            setFeedback("");
            setIsAnswered(false);
            setIsProcessing(false);
            setShowBetterLuckMessage(false);
            setBetterLuckCountdown(0);
            timeExpiryHandled.current = false;

            if (submitTimeoutRef.current) {
                clearTimeout(submitTimeoutRef.current);
                submitTimeoutRef.current = null;
            }
        }
    }, [roomData?.currentQuestion]);

    useEffect(() => {
        // Skip for bot battles — LocalBattleEngine handles question advancement internally
        if (isBotBattle) return;
        if (
            roomData?.questionTransition &&
            roomData?.nextQuestionStartTime &&
            roomData?.hostId === userId
        ) {
            const now = Date.now();
            const transitionTimeLeft = roomData.nextQuestionStartTime - now;

            const timeoutId = setTimeout(() => {
                if (roomData?.questionTransition) {
                    // Pass roomData and battleQuestions to bypass the final network fetch, making the question switch instant!
                    battleManager.moveToNextQuestion(roomId as string, roomData, battleQuestions).catch((error) => {
                        console.error("Failed to move to next question:", error);
                    });
                }
            }, Math.max(0, transitionTimeLeft));

            return () => clearTimeout(timeoutId);
        }
    }, [roomData?.questionTransition, roomData?.nextQuestionStartTime, roomData?.hostId, userId, roomId, isBotBattle]);

    useEffect(() => {
        if (roomData?.questionTransition) {
            setShowBetterLuckMessage(false);
            setBetterLuckCountdown(0);
            setFeedback("");
        }
    }, [roomData?.questionTransition]);

    // Add this helper function at the top of your battle-screen.tsx component
    function normalizeRoomId(roomId) {
        if (!roomId) return "";
        if (Array.isArray(roomId)) return roomId[0];
        return String(roomId);
    }

    useEffect(() => {
        if (!roomId) return;
        // Skip Firebase listeners for bot battles — LocalBattleEngine drives state instead
        if (isBotBattle) {
            console.log('🟢 [LocalBattle] Firebase room listener SKIPPED — using local engine');
            return;
        }

        // Clean up any previous listener before setting up a new one
        if (roomUnsubscribeRef.current) {
            roomUnsubscribeRef.current();
            roomUnsubscribeRef.current = null;
        }

        const checkBlockedAndExit = async () => {
            const rid = normalizeRoomId(roomId);
            let blockedRooms = [];
            try {
                blockedRooms = JSON.parse(
                    (await AsyncStorage.getItem("blockedRooms")) || "[]"
                );
            } catch (e) { }

            if (blockedRooms.includes(rid)) {
                await battleManager.removeRoomListener(rid);
                await battleManager.resetUserBattleState();
                await clearBattleState();

                if (!navigationInProgress.current) {
                    navigationInProgress.current = true;
                    router.replace("/user/home");
                }
                return true;
            }
            return false;
        };

        checkBlockedAndExit().then((isBlocked) => {
            if (isBlocked) return;

            // ─── BANDWIDTH OPTIMIZATION: Split room listener ─────────────────
            // Instead of onValue on the entire rooms/{roomId} (~600 bytes per fire),
            // we listen to sub-paths separately. Firebase only re-downloads the
            // changed sub-path, reducing per-event bandwidth by ~60%.
            const roomPath = `rooms/${roomId}`;
            const unsubscribes: (() => void)[] = [];
            const roomDataRef = { current: null as any };

            // Helper to merge partial updates into roomData
            const mergeAndUpdate = (path: string, value: any) => {
                if (value === null && path === "") {
                    // Room deleted
                    if (!navigationInProgress.current) {
                        navigationInProgress.current = true;
                        unsubscribes.forEach(u => u());
                        roomUnsubscribeRef.current = null;
                        cleanupTimers();
                        router.replace("/user/home");
                    }
                    return;
                }

                const prev = roomDataRef.current || {};
                let merged: any;

                if (path === "") {
                    merged = value;
                } else if (path === "players") {
                    merged = { ...prev, players: value };
                } else {
                    merged = { ...prev, [path]: value };
                }

                roomDataRef.current = merged;

                // Blocked room check
                const rid = normalizeRoomId(roomId);
                if (isRoomBlocked(rid)) {
                    unsubscribes.forEach(u => u());
                    roomUnsubscribeRef.current = null;
                    if (!navigationInProgress.current) {
                        navigationInProgress.current = true;
                        clearBattleState().then(() => router.replace("/user/home"));
                    }
                    return;
                }

                // Player connectivity check
                if (merged && merged.status === "playing" && merged.players) {
                    const currentUserInRoom =
                        merged.players[userId] && merged.players[userId].connected !== false;
                    if (!currentUserInRoom) {
                        if (!navigationInProgress.current) {
                            navigationInProgress.current = true;
                            clearBattleState().then(() => router.replace("/user/home"));
                        }
                        return;
                    }
                }

                setRoomData(merged);
                setNetworkError(false);

                // Handle finished state
                if (merged.status === "finished" && !navigationInProgress.current) {
                    navigationInProgress.current = true;
                    setIsLeaving(true);
                    unsubscribes.forEach(u => u());
                    roomUnsubscribeRef.current = null;

                    const playerArray =
                        merged.results || calculatePlayerScores(merged.players || {});

                    cleanupTimers();
                    try { battleManager.removeRoomListener(roomId as string); } catch (_) { }

                    navigateToResultsWithAd({
                        roomId: roomId as string,
                        players: JSON.stringify(playerArray),
                        totalQuestions: merged.totalQuestions?.toString() || "25",
                        currentUserId: userId,
                        endReason: merged.gameEndReason || "game_completed",
                        battleMode: (paramBattleMode as string) || (merged.matchmakingRoom ? "random" : "room"),
                        isHost: merged.hostId === userId ? "true" : "false",
                    });
                }
            };

            // Initial full load (one-shot) then switch to sub-path listeners
            if (isBotBattle) {
                // Bot battles: use RTDB listeners (existing approach)
                const roomRef = ref(database, `rooms/${roomId}`);
                let initialLoadDone = false;

                const initialUnsub = onValue(roomRef, (snapshot) => {
                    const data = snapshot.val();
                    if (!initialLoadDone) {
                        initialLoadDone = true;
                        mergeAndUpdate("", data);

                        // Detach full listener, attach lightweight sub-path listeners
                        setTimeout(() => {
                            off(roomRef, "value");

                            // Players — most frequent changes (scores, answers)
                            const playersRef = ref(database, `${roomPath}/players`);
                            const playersUnsub = onValue(playersRef, (snap) => {
                                mergeAndUpdate("players", snap.val());
                            });
                            unsubscribes.push(playersUnsub);

                            // Game state fields — change each question round
                            const stateFields = ["status", "currentQuestion", "questionTransition",
                                "nextQuestionStartTime", "currentWinner", "currentLevel",
                                "gameEndReason", "results"];
                            for (const field of stateFields) {
                                const fieldRef = ref(database, `${roomPath}/${field}`);
                                const fieldUnsub = onValue(fieldRef, (snap) => {
                                    mergeAndUpdate(field, snap.val());
                                });
                                unsubscribes.push(fieldUnsub);
                            }
                        }, 0);
                    }
                }, (error) => {
                    console.error("Database listener error:", error);
                    setNetworkError(true);
                    if (!navigationInProgress.current) {
                        navigationInProgress.current = true;
                        safeTimeout(async () => {
                            await clearBattleState();
                            router.replace("/user/home");
                        }, 2000);
                    }
                });
                unsubscribes.push(initialUnsub);
            } else {
                // Human battles: use Firestore onSnapshot (delivers delta updates)
                const firestoreUnsub = subscribeToRoom(
                    roomId as string,
                    (roomData) => {
                        if (!roomData) {
                            // Room deleted or doesn't exist
                            if (!navigationInProgress.current) {
                                navigationInProgress.current = true;
                                unsubscribes.forEach(u => u());
                                roomUnsubscribeRef.current = null;
                                cleanupTimers();
                                router.replace("/user/home");
                            }
                            return;
                        }
                        mergeAndUpdate("", roomData);
                    },
                    (error) => {
                        console.error("Firestore listener error:", error);
                        setNetworkError(true);
                        if (!navigationInProgress.current) {
                            navigationInProgress.current = true;
                            safeTimeout(async () => {
                                await clearBattleState();
                                router.replace("/user/home");
                            }, 2000);
                        }
                    }
                );
                unsubscribes.push(firestoreUnsub);
            }

            roomUnsubscribeRef.current = () => {
                unsubscribes.forEach(u => u());
            };
        });

        return () => {
            if (roomUnsubscribeRef.current) {
                roomUnsubscribeRef.current();
                roomUnsubscribeRef.current = null;
            }
        };
    }, [roomId, userId, isBotBattle]); // Removed isLeaving — it caused stale closure + re-run loop

    // NOTE: The "finished" status is handled exclusively by the onValue listener above.
    // A separate useEffect watching roomData?.status was removed to prevent race conditions
    // where both handlers fired simultaneously and competed over ads / navigation.

    const otherWinnerAnnouncedRef = useRef(false);
    const inputRef = useRef<TextInput>(null);

    const navigationInProgress = useRef(false);

    useEffect(() => {
        if (!roomData?.players) return;

        const winners = Object.entries(roomData.players)
            .filter(([uid, p]) => (p as Player).winner === true)
            .map(([uid]) => uid);

        if (
            winners.length > 0 &&
            winners[0] !== userId &&
            !otherWinnerAnnouncedRef.current
        ) {
            otherWinnerAnnouncedRef.current = true;
        }
    }, [roomData?.players, userId]);

    useEffect(() => {
        if (serverOffset === null) return;
        if (
            roomData &&
            roomData.status === "playing" &&
            roomData.questionStartedAt &&
            !roomData.questionTransition
        ) {
            cleanupTimers();
            // Handle both epoch ms (number) and Firestore Timestamp objects
            const rawStartTime = roomData.questionStartedAt as any;
            const startTime: number = typeof rawStartTime === 'number'
                ? rawStartTime
                : (rawStartTime?.toMillis ? rawStartTime.toMillis() : rawStartTime?.seconds ? rawStartTime.seconds * 1000 : Date.now());
            const timeLimit = roomData.questionTimeLimit || 15;
            const updateTimer = () => {
                const serverNow = Date.now() + serverOffset;
                const elapsed = Math.floor((serverNow - startTime) / 1000);
                const remaining = Math.max(0, timeLimit - elapsed);
                setTimeLeft(remaining);
                if (remaining === 0) {
                    cleanupTimers();
                    if (!timeExpiryHandled.current) {
                        timeExpiryHandled.current = true;
                        handleTimeExpiry();
                    }
                }
            };
            updateTimer();
            timerRef.current = setInterval(updateTimer, 1000);
        } else {
            cleanupTimers();
        }
        return cleanupTimers;
    }, [
        roomData?.questionStartedAt,
        roomData?.questionTransition,
        roomData?.status,
        cleanupTimers,
        handleTimeExpiry,
        serverOffset,
    ]);

    useEffect(() => {
        if (!roomData?.questionTransition && !isAnswered && timeLeft > 0) {
            const timer = setTimeout(() => {
                inputRef.current?.focus();
            }, 100);
            return () => clearTimeout(timer);
        }
    }, [roomData?.currentQuestion, roomData?.questionTransition]);

    // Re-focus input when question changes or transition ends
    useEffect(() => {
        if (!roomData?.questionTransition && !isAnswered && timeLeft > 0 && !isProcessing) {
            const timer = setTimeout(() => {
                inputRef.current?.focus();
            }, 100);
            return () => clearTimeout(timer);
        }
    }, [roomData?.currentQuestion, isAnswered, roomData?.questionTransition, isProcessing]);

    // Cleanup on unmount
    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
            navigationInProgress.current = true; // Prevent any new navigation
            cleanupTimers();

            // Only run Firebase cleanup for human battles
            if (roomId && !isLeaving && !isBotBattle) {
                try {
                    battleManager.removeRoomListener(roomId as string);
                    battleManager
                        .updatePlayerConnection(roomId as string, false)
                        .catch(() => { });
                    // Clean up per-room Maps in BattleManager
                    battleManager.cleanupBattleSession(roomId as string);
                } catch (error) {
                    console.error("Cleanup error:", error);
                }
            }

            clearBattleState().catch(console.error);
        };
    }, [roomId, cleanupTimers, clearBattleState, isLeaving, isBotBattle]);

    const confirmLeave = useCallback(async () => {
        if (isLeaving || navigationInProgress.current) {
            return;
        }

        navigationInProgress.current = true;
        setIsLeaving(true);
        setShowLeaveModal(false);

        // Clear all timers immediately
        cleanupTimers();

        // ─── Bot Battle Early Exit ──────────────────────────────────────────
        if (isBotBattle) {
            // End the local battle engine, generating results from current state
            const results = localBattle.endBattle();
            const hostScore = localBattle.battleState?.players?.[userId!]?.score || 0;

            // Fire-and-forget: persist score for questions completed so far
            if (userId && hostScore > 0) {
                persistResults(userId, hostScore).catch((err) =>
                    console.error('[BotBattle] persistResults on early exit:', err)
                );
            }

            const playerArray = results.length > 0 ? results : [];

            navigateToResultsWithAd({
                roomId: (roomId as string) || 'bot-battle',
                players: JSON.stringify(playerArray),
                totalQuestions: (localBattle.battleState?.totalQuestions ?? 25).toString(),
                currentUserId: userId as string,
                endReason: 'player_left',
                battleMode: (paramBattleMode as string) || 'computer',
                isHost: 'true',
            });
            return;
        }

        // ─── Human Battle Exit (unchanged) ──────────────────────────────────
        try {
            if (roomId) {
                battleManager.removeRoomListener(roomId as string);
            }

            const results =
                roomData?.status === "playing"
                    ? await battleManager.leaveDuringBattle(roomId as string)
                    : await battleManager.leaveRoom(roomId as string);

            if (roomData?.status === "playing") {
                // Show ad then go to results (same flow as natural battle end)
                const params: Record<string, string> = {
                    roomId: roomId as string,
                    players: JSON.stringify(results ?? []),
                    totalQuestions: (roomData?.totalQuestions ?? 0).toString(),
                    currentUserId: userId as string,
                    endReason: roomData?.hostId === userId ? "host_left" : "player_left",
                    battleMode: (paramBattleMode as string) || (roomData?.matchmakingRoom ? "random" : "room"),
                    isHost: (paramIsHost as string) || (roomData.hostId === userId ? "true" : "false"),
                };
                navigateToResultsWithAd(params);
            } else {
                await clearBattleState();
                router.replace("/user/home");
            }
        } catch (error) {
            console.error("[confirmLeave] error", error);
            await clearBattleState();
            router.replace("/user/home");
        }
    }, [isLeaving, roomId, roomData, userId, cleanupTimers, clearBattleState, isBotBattle, localBattle]);

    useFocusEffect(
        useCallback(() => {
            const onBackPress = () => {
                if (!isLeaving && !showLeaveModal && !navigationInProgress.current) {
                    setShowLeaveModal(true);
                }
                return true;
            };

            const subscription = BackHandler.addEventListener(
                "hardwareBackPress",
                onBackPress
            );

            return () => subscription.remove();
        }, [isLeaving, showLeaveModal])
    );

    const handleInputChange = async (text: string) => {
        if (isAnswered || timeLeft <= 0 || isProcessing) return;
        const normalizedAnswer = text.trim().toLowerCase();
        const currentQ = battleQuestions?.[roomData.currentQuestion];
        const normalizedCorrect = currentQ?.correctAnswer?.toLowerCase();

        if (normalizedAnswer === normalizedCorrect) {
            handleAnswerSubmit(text);
        }
        setUserAnswer(text);
    };

    const handleAnswerSubmit = async (answer: string) => {
        if (!battleQuestions.length || !userId || isAnswered || isProcessing) {
            return;
        }

        const currentQ = battleQuestions[roomData.currentQuestion];
        if (!currentQ) return;

        const normalizedAnswer = answer.trim().toLowerCase();
        const normalizedCorrect = currentQ.correctAnswer.toLowerCase();

        // Immediate feedback for wrong answers
        if (normalizedAnswer !== normalizedCorrect) {
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
            setFeedback("❌ Wrong answer, try again");
            setUserAnswer("");

            // For bot battles, still notify the engine of the incorrect answer
            if (isBotBattle) {
                localBattle.submitAnswer(normalizedAnswer);
            }

            // Clear feedback after 2 seconds
            safeTimeout(() => setFeedback(""), 2000);
            return;
        }

        setIsProcessing(true);
        try {
            let isFirstCorrect = false;

            if (isBotBattle) {
                // Bot battle path: submit to LocalBattleEngine (synchronous, in-memory)
                const result = localBattle.submitAnswer(normalizedAnswer);
                isFirstCorrect = result.isFirstCorrect;
                console.log(`🟢 [LocalBattle] Answer submitted locally: "${normalizedAnswer}" → ${result.isCorrect ? 'CORRECT' : 'WRONG'} (no Firebase write)`);

                if (!result.accepted) {
                    // Question already has a winner — answer rejected
                    setIsProcessing(false);
                    return;
                }
            } else {
                // Human battle path: submit to Firebase via BattleManager
                isFirstCorrect = await battleManager.submitAnswer(
                    roomId as string,
                    roomData.currentQuestion,
                    normalizedAnswer,
                    roomData,
                    currentQ
                );
            }

            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

            // Play appropriate sound
            if (isFirstCorrect) {
                await SoundManager.playSound("rightAnswerSoundEffect");
            }

            setIsAnswered(true);

            // Clear feedback after showing for a while
            safeTimeout(() => setFeedback(""), 3000);
        } catch (error) {
            console.error("Answer submission error:", error);
            setFeedback("❌ Error submitting answer. Please try again.");
            safeTimeout(() => setFeedback(""), 2000);
        } finally {
            setIsProcessing(false);
        }
    };

    const calculatePlayerScores = (players: { [key: string]: Player }) => {
        return Object.keys(players)
            .map((id) => ({
                userId: id,
                username: players[id].username || players[id].name || "Unknown Player",
                score: players[id].score || 0,
                avatar: players[id].avatar || 0,
                finalScore: players[id].score || 0,
            }))
            .sort((a, b) => b.score - a.score);
    };

    const getTimerColor = () => {
        const percentage = timeLeft / 15;
        if (percentage > 0.6) return "#10B981";
        if (percentage > 0.3) return "#F59E0B";
        return "#EF4444";
    };

    const renderProfileImages = () => {
        if (!roomData?.players) return null;

        const players = Object.entries(roomData.players || {}).map(
            ([id, player]) => ({
                id,
                ...(player as Player),
                avatar:
                    typeof (player as Player).avatar === "number"
                        ? (player as Player).avatar
                        : parseInt((player as Player).avatar as string) || 0,
            })
        );

        const elements = [];
        players.forEach((player, index) => {
            elements.push(
                <View key={`player-${player.id}`} className="items-center">
                    <View className="rounded-full bg-gray-300 dark:bg-gray-600 items-center justify-center border-2 border-primary">
                        <Image
                            source={avatarImages(player.avatar)}
                            className="w-full h-full rounded-full"
                            style={{ width: 48, height: 48 }}
                            resizeMode="cover"
                        />
                    </View>
                    <Text className="text-xs mt-1 text-center max-w-16 text-black dark:text-gray-50" numberOfLines={1}>
                        {player.username || player.name}
                        {player.id === userId ? " (You)" : ""}
                    </Text>
                    <Text className="text-xs text-center text-primary font-bold">
                        {player.score || 0} pts
                    </Text>
                </View>
            );

            if (index < players.length - 1) {
                elements.push(
                    <View key={`sword-${index}`} className="items-center justify-center">
                        <Image
                            source={require("../../assets/icons/swords.png")}
                            style={{ width: 20, height: 20 }}
                            tintColor={isDark ? "#FF8C5A" : "#F05A2A"}
                        />
                    </View>
                );
            }
        });

        return (
            <View className="flex-row items-center justify-center space-x-2 mb-2">
                {elements}
            </View>
        );
    };

    if (networkError) {
        return (
            <View className="flex-1 bg-primary justify-center items-center p-4">
                <Text className="text-white text-xl mb-4 text-center">
                    Network Error
                </Text>
                <Text className="text-gray-300 text-center mb-6">
                    Please check your internet connection and try again.
                </Text>
                <TouchableOpacity
                    className="bg-white dark:bg-dark-surface px-6 py-3 rounded-xl"
                    onPress={() => router.replace("/user/home")}
                >
                    <Text className="text-primary font-bold">Go Back</Text>
                </TouchableOpacity>
            </View>
        );
    }

    // When we're leaving (voluntarily or battle ended), show a calm
    // "loading results" screen instead of the raw bg-primary status spinner.
    // The ad plays on top of this, then we navigate to results.
    if (isLeaving) {
        return (
            <View className="flex-1 bg-primary justify-center items-center">
                <ActivityIndicator size="large" color="white" />
                <Text className="text-white mt-4 text-base font-semibold">
                    Opening results...
                </Text>
            </View>
        );
    }

    // IMPROVED LOADING CONDITION with timeout indicator
    if (!roomData && !networkError) {
        return (
            <View className="flex-1 bg-primary justify-center items-center">
                <ActivityIndicator size="large" color="white" />
            </View>
        );
    }

    if (roomData && roomData.status !== "playing" && !isLeaving) {
        return (
            <View className="flex-1 bg-primary justify-center items-center">
                <ActivityIndicator size="large" color="white" />
                <Text className="text-white mt-2 text-sm">
                    Loading...
                </Text>
            </View>
        );
    }

    if (!battleQuestions || battleQuestions.length === 0) {
        return (
            <View className="flex-1 bg-primary justify-center items-center">
                <ActivityIndicator size="large" color="white" />
                <Text className="text-white mt-4">Loading questions...</Text>
            </View>
        );
    }

    if (
        roomData.currentQuestion === undefined ||
        roomData.currentQuestion === null
    ) {
        return (
            <View className="flex-1 bg-primary justify-center items-center">
                <ActivityIndicator size="large" color="white" />
                <Text className="text-white mt-4">Preparing questions...</Text>
            </View>
        );
    }

    const questionsArray = battleQuestions.length > 0 ? battleQuestions : [];
    const currentQuestion = questionsArray[roomData.currentQuestion];

    if (!currentQuestion) {
        return (
            <View className="flex-1 bg-primary justify-center items-center">
                <Text className="text-white text-xl">Loading next question...</Text>
            </View>
        );
    }

    return (
        <View className="flex-1 bg-background dark:bg-dark-bg">
            <LinearGradient
                colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
            >
                <View className="px-4 py-3">
                    <View className="flex-row justify-between items-center">
                        <Text className="text-white text-[18px] font-black">
                            Level {roomData?.currentLevel || 1}
                        </Text>
                        <View className="flex-row items-center gap-2">
                            <View className="flex-row items-center bg-white/20 px-2.5 py-1 rounded-full">
                                <Text className="text-white text-[11px] font-bold">
                                    {roomData?.players?.[userId!]?.score || 0} pts
                                </Text>
                            </View>
                            <View className="flex-row items-center bg-white/20 px-2.5 py-1 rounded-full">
                                <Text className="text-white text-[11px] font-bold">
                                    Battle Mode
                                </Text>
                            </View>
                            <TouchableOpacity onPress={() => setShowLeaveModal(true)}>
                                <View className="flex-row items-center bg-red-500 px-2.5 py-1 rounded-full">
                                    <Text className="text-white text-[11px] font-bold">Leave</Text>
                                </View>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </LinearGradient>
            <ScrollView className="flex-1" keyboardShouldPersistTaps="always" bounces={false}>
                <View className="flex-1 p-2">
                    <View className="flex-row justify-between items-center mb-2">
                        <CircularProgress
                            size={70}
                            progress={
                                (roomData?.currentQuestion + 1) / roomData?.totalQuestions
                            }
                            strokeWidth={8}
                            color="#F97316"
                            trackColor={isDark ? "#29313B" : "#e0e0e0"}
                            text={`${roomData?.currentQuestion + 1}/${roomData?.totalQuestions
                                }`}
                        />
                        <View className="flex-1 ml-4">
                            <View className="flex-row justify-between mb-1">
                                <Text className="text-primary">Time Remaining:</Text>
                                <Text className="text-primary font-bold">{timeLeft}s</Text>
                            </View>
                            <View className="bg-gray-300 dark:bg-gray-700 h-4 rounded-full overflow-hidden">
                                <View
                                    className="h-full rounded-full transition-all duration-1000"
                                    style={{
                                        backgroundColor: getTimerColor(),
                                        width: `${(timeLeft / 15) * 100}%`,
                                    }}
                                />
                            </View>
                        </View>
                    </View>

                    {renderProfileImages()}

                    <View className="bg-surface dark:bg-dark-surface overflow-hidden rounded-2xl border border-border-warm dark:border-dark-border">
                        <Text className="text-2xl font-black bg-surface-warm dark:bg-dark-elevated px-2 py-6 text-text-primary dark:text-dark-text-primary text-center">
                            {currentQuestion?.question}
                        </Text>
                        <View className="p-5">
                            <TextInput
                                className={`bg-custom-gray dark:bg-gray-800 p-4 py-2 rounded-xl text-xl text-center text-black dark:text-gray-50 border ${isAnswered || timeLeft <= 0 || isProcessing ? 'opacity-50' : ''} border-gray-100 dark:border-dark-border`}
                                ref={inputRef}
                                value={userAnswer}
                                onChangeText={handleInputChange}
                                placeholder="Type Your Answer"
                                placeholderTextColor={isDark ? "#9CA3AF" : "#555"}
                                keyboardType="numeric"
                                editable={!isAnswered && timeLeft > 0 && !isProcessing}
                                autoFocus={true}
                            />
                            {feedback && (
                                <Text className={`text-center mt-2 ${feedback.includes("✅") ? "text-green-500" : "text-red-500"}`}>
                                    {feedback}
                                </Text>
                            )}
                        </View>
                    </View>

                    {Object.values(roomData?.players || {}).map((player, index) => {
                        const typedPlayer = player as Player;
                        if (typedPlayer.winner) {
                            return (
                                <Text
                                    key={`winner-${index}`}
                                    className="text-green-500 text-center mt-4"
                                >
                                    🏆 {typedPlayer.username || typedPlayer.name} got it right!
                                    (+4 pt)
                                </Text>
                            );
                        }
                        return null;
                    })}

                    {timeLeft === 0 && !roomData.questionTransition && (
                        <View className="mt-3">
                            {showBetterLuckMessage ? (
                                <Text className="text-red-500 text-sm text-center font-semibold">

                                </Text>
                            ) : (
                                <Text className="text-red-500 text-center">
                                    Time's up! The correct answer was{" "}
                                    {currentQuestion?.correctAnswer}.
                                </Text>
                            )}
                        </View>
                    )}

                </View>
            </ScrollView>
            <LeaveConfirmationModal
                visible={showLeaveModal}
                onCancel={() => setShowLeaveModal(false)}
                onConfirm={confirmLeave}
            />
        </View>
    );
}
