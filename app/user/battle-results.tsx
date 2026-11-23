import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    BackHandler,
    Image,
    ScrollView,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import Share from "react-native-share";
import ViewShot from "react-native-view-shot";
import SoundManager from "../../components/soundManager";
import { battleManager } from "../../utils/battleManager";
import { useTheme } from "../../contexts/ThemeContext";
import {
    deleteRoom,
    getRoomData,
    removePlayer,
    updatePlayer,
    updateRoom
} from "../../utils/firebaseService";
const logo = require("../../assets/branding/tezmaths-full-logo.png");

// ─── Subscription flag ────────────────────────────────────────────────────────
// Set to true for subscribers to skip interstitial ads. Wire up real logic later.
const IS_SUBSCRIBED = false;

// Helper function to normalize roomId
function normalizeRoomId(roomId: any) {
    if (!roomId) return "";
    if (Array.isArray(roomId)) return roomId[0];
    return String(roomId);
}

interface PlayerData {
    name?: string;
    username?: string;
    avatar?: number | string;
    score?: number | string;
    userId?: string;
    isHost?: boolean;
    ready?: boolean;
    connected?: boolean;
    onResultsScreen?: boolean;
}

interface BattlePlayer {
    userId: string;
    username: string;
    avatar: number;
    score: number;
}

interface UserData {
    avatar: number;
    username: string;
}

interface BattleDataState {
    players: BattlePlayer[];
    totalQuestions: number;
    userRank: number;
    userScore: number;
    isValid: boolean;
}

interface RoomState {
    roomId: string;
    roomData: any;
    currentUserId: string;
    isLastPlayerOnScreen: boolean;
    totalPlayersOnScreen: number;
}

const shareConfig = {
    additionalText:
        "🧮 Discover TezMaths - the ultimate free math-boosting app! Features multiple quizzes, proven tricks, comprehensive guides, and so much more to supercharge your mathematical skills! 🚀",
    playStoreLink:
        "https://play.google.com/store/apps/details?id=com.tezmathsteam.tezmaths",
    downloadText:
        "📲 Download TezMaths now and unlock your mathematical potential!",
    hashtags:
        "#TezMaths #MathQuiz #BrainTraining #Education #MathSkills #LearningApp #FreeApp",
};

const avatarImages = (avatar: number | string) => {
    const avatarNumber = Number(avatar) || 0;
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

export default function BattleResultsScreen() {
    const params = useLocalSearchParams();
    const { roomId, players, totalQuestions, currentUserId, battleMode } = params;
    const { isDark } = useTheme();

    const viewShotRef = useRef<ViewShot>(null);
    const soundPlayed = useRef(false);
    const hasNavigatedAway = useRef(false);
    const isUnmounting = useRef(false);
    const localCleanupDone = useRef(false);
    const resultsScreenMarked = useRef(false);
    const firebaseCleanupDone = useRef(false);
    const roomListener = useRef<(() => void) | null>(null);
    const cleanupInProgress = useRef(false);
    const isVoluntaryLeave = useRef(false);

    // State management for all battle data
    const [roomState, setRoomState] = useState<RoomState>({
        roomId: "",
        roomData: null,
        currentUserId: "",
        isLastPlayerOnScreen: false,
        totalPlayersOnScreen: 0,
    });

    const [isSharing, setIsSharing] = useState(false);
    const [userData, setUserData] = useState<UserData>({
        avatar: 0,
        username: "player",
    });
    const [battleData, setBattleData] = useState<BattleDataState>({
        players: [],
        totalQuestions: 0,
        userRank: 0,
        userScore: 0,
        isValid: false,
    });
    const [errorMessage, setErrorMessage] = useState("");
    const [isNavigating, setIsNavigating] = useState(false);
    const [isDataLoaded, setIsDataLoaded] = useState(false);
    const isDataLoadedRef = useRef(false);
    const [battleModeState, setBattleModeState] = useState<
        "random" | "room" | null
    >(null);

    const markPlayerOnResultsScreen = useCallback(
        async (onScreen: boolean) => {
            try {
                if (!roomId || !currentUserId) return;

                const roomIdStr = normalizeRoomId(roomId);
                const userIdStr = normalizeRoomId(currentUserId);

                const updates: any = {
                    onResultsScreen: onScreen,
                    lastActivity: Date.now(),
                    connected: onScreen,
                };

                if (!onScreen) {
                    updates.ready = false;
                    updates.inBattle = false;
                }

                await updatePlayer(roomIdStr, userIdStr, updates);
            } catch (error) {
                console.error("[markPlayerOnResultsScreen] Error:", error);
            }
        },
        [roomId, currentUserId]
    );

    const setupRoomListener = useCallback(() => {
        try {
            if (!roomId || !currentUserId || roomListener.current) return;

            // Skip listener for bot/computer battles — no rematch room to detect,
            // and battle-screen's RTDB listener may still be cleaning up.
            // Random battles also don't use room-based rematch (they start fresh matchmaking).
            const modeStr = Array.isArray(battleMode) ? battleMode[0] : (battleMode || '');
            if (modeStr === 'computer' || modeStr === 'random') return;
            const roomIdStr = normalizeRoomId(roomId);
            const userIdStr = normalizeRoomId(currentUserId);
            const unsubscribe = battleManager.listenToRoom(roomIdStr, (roomData: any) => {
                if (hasNavigatedAway.current || isUnmounting.current) return;
                if (roomData) {
                    if (roomData.rematchRoomId && isVoluntaryLeave.current && !hasNavigatedAway.current) {
                        hasNavigatedAway.current = true;
                        if (roomListener.current) {
                            roomListener.current();
                            roomListener.current = null;
                        }

                        // ── NEW: mark guest as disconnected from old room before leaving ──
                        updatePlayer(roomIdStr, userIdStr, {
                            connected: false,
                            onResultsScreen: false,
                            lastActivity: Date.now(),
                        }).catch(console.warn);

                        router.replace({
                            pathname: "/user/battle-room",
                            params: {
                                roomId: roomData.rematchRoomId,
                                isHost: "false",
                                battleMode: "room",
                            },
                        });
                        return;
                    }

                    const playersOnScreen = Object.values(roomData.players || {}).filter(
                        (player: any) =>
                            player.onResultsScreen === true && player.connected !== false
                    );
                    const totalPlayersOnScreen = playersOnScreen.length;
                    const amIOnScreen = playersOnScreen.some(
                        (player: any) => player.userId === userIdStr
                    );
                    const isLastPlayerOnScreen = totalPlayersOnScreen === 1 && amIOnScreen;
                    setRoomState((prev) => ({
                        ...prev,
                        roomData,
                        isLastPlayerOnScreen,
                        totalPlayersOnScreen,
                    }));
                } else {
                    // Room was deleted.
                    if (roomListener.current) {
                        roomListener.current();
                        roomListener.current = null;
                    }
                    if (!hasNavigatedAway.current && !isVoluntaryLeave.current && !isDataLoadedRef.current) {
                        hasNavigatedAway.current = true;
                        router.replace('/user/home');
                    }
                }
            });
            roomListener.current = unsubscribe;
        } catch (error) {
            console.error("[setupRoomListener] Error:", error);
        }
    }, [roomId, currentUserId, battleMode]);

    const removePlayerFromRoom = useCallback(async () => {
        try {
            if (!roomId || !currentUserId) return;

            const roomIdStr = normalizeRoomId(roomId);
            const userIdStr = normalizeRoomId(currentUserId);

            // Remove player using service
            await removePlayer(roomIdStr, userIdStr);

            // Check if was host and promote another
            const { data: roomData, exists } = await getRoomData(roomIdStr);
            if (exists && roomData && roomData.hostId === userIdStr) {
                const remainingPlayers = Object.keys(roomData.players || {}).filter(
                    (id) => id !== userIdStr
                );
                if (remainingPlayers.length > 0) {
                    await updatePlayer(roomIdStr, remainingPlayers[0], { isHost: true });
                    // Note: hostId update would need updateRoom service enhancement
                }
            }
        } catch (error) {
            console.error("[removePlayerFromRoom] Error:", error);
        }
    }, [roomId, currentUserId]);


    const checkIfLastPlayerOnScreen = useCallback(async () => {
        try {
            if (!roomId || !currentUserId) return { isLast: false, total: 0 };

            const roomIdStr = normalizeRoomId(roomId);
            const userIdStr = normalizeRoomId(currentUserId);

            const { data: roomData, exists } = await getRoomData(roomIdStr);
            if (!exists || !roomData) return { isLast: false, total: 0 };

            const currentTime = Date.now();
            const activePlayersOnScreen = Object.values(
                roomData.players || {}
            ).filter((player: any) => {
                const isOnScreen = player.onResultsScreen === true;
                const isConnected = player.connected !== false;
                const recentActivity =
                    player.lastActivity && currentTime - player.lastActivity < 30000;
                return isOnScreen && isConnected && recentActivity;
            });

            const totalPlayersOnScreen = activePlayersOnScreen.length;
            const amIOnScreen = activePlayersOnScreen.some(
                (player: any) => player.userId === userIdStr
            );
            const isLastPlayerOnScreen = totalPlayersOnScreen === 1 && amIOnScreen;

            return { isLast: isLastPlayerOnScreen, total: totalPlayersOnScreen };
        } catch (error) {
            console.error("[checkIfLastPlayerOnScreen] Error:", error);
            return { isLast: false, total: 0 };
        }
    }, [roomId, currentUserId]);


    const storeRoomDataAndCheckStatus = useCallback(async () => {
        try {
            if (!roomId || !currentUserId) return;

            const roomIdStr = normalizeRoomId(roomId);
            const userIdStr = normalizeRoomId(currentUserId);

            // Mark player on results screen first
            if (!resultsScreenMarked.current) {
                await markPlayerOnResultsScreen(true);
                resultsScreenMarked.current = true;
            }

            // Setup listener
            setupRoomListener();

            // Initial status check
            await new Promise((resolve) => setTimeout(resolve, 500));
            const { isLast, total } = await checkIfLastPlayerOnScreen();

            setRoomState((prev) => ({
                ...prev,
                roomId: roomIdStr,
                currentUserId: userIdStr,
                isLastPlayerOnScreen: isLast,
                totalPlayersOnScreen: total,
            }));
        } catch (error) {
            console.error("[storeRoomDataAndCheckStatus] Error:", error);
        }
    }, [
        roomId,
        currentUserId,
        markPlayerOnResultsScreen,
        setupRoomListener,
        checkIfLastPlayerOnScreen,
    ]);

    const performLocalCleanup = useCallback(async () => {
        if (localCleanupDone.current || cleanupInProgress.current) return;

        cleanupInProgress.current = true;
        localCleanupDone.current = true;

        try {
            if (roomListener.current) {
                roomListener.current();
                roomListener.current = null;
            }

            await battleManager.resetUserBattleState();
            await battleManager.cleanup();
        } catch (error) {
            console.error("[BattleResults] Local cleanup error:", error);
        } finally {
            cleanupInProgress.current = false;
        }
    }, []);

    const performFirebaseCleanup = useCallback(async () => {
        if (firebaseCleanupDone.current || !roomState.roomId) return;
        firebaseCleanupDone.current = true;
        try {
            const { data: roomData, exists } = await getRoomData(roomState.roomId);
            if (exists && roomData) {
                const remainingPlayers = Object.keys(roomData.players || {});
                if (remainingPlayers.length <= 1) {
                    await deleteRoom(roomState.roomId);
                    await battleManager.cleanupRoom(roomState.roomId, "last_player_cleanup");
                }
            }
        } catch (error) {
            console.error("[BattleResults] Firebase cleanup error:", error);
            firebaseCleanupDone.current = false;
        }
    }, [roomState.roomId]);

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

    useEffect(() => {
        const initializeData = async () => {
            try {
                // Reset flags
                hasNavigatedAway.current = false;
                localCleanupDone.current = false;
                isUnmounting.current = false;
                firebaseCleanupDone.current = false;
                cleanupInProgress.current = false;
                isVoluntaryLeave.current = false;
                setIsNavigating(false); // Make SURE spinner clears on re-entry!

                setBattleModeState((battleMode as "random" | "room" | null) || null);

                // Validate & mark data loaded FIRST, then set up listener.
                // This prevents the room-listener null handler from redirecting
                // to home if the room is deleted before the listener is ready.
                validateBattleData();
                setIsDataLoaded(true);
                isDataLoadedRef.current = true;

                await storeRoomDataAndCheckStatus();
            } catch (error) {
                console.error("[initializeData] Error:", error);
                setErrorMessage("Failed to load battle data");
            }
        };

        initializeData();
    }, [storeRoomDataAndCheckStatus]);

    const validateBattleData = useCallback(() => {
        try {
            // Check required parameters
            if (!roomId || !players || !currentUserId) {
                setErrorMessage("Battle data incomplete. Returning to menu...");
                setTimeout(() => {
                    router.replace("/user/multiplayer-mode-selection");
                }, 1000);
                return;
            }

            // Parse players data with better error handling
            let parsedPlayers: any[] = [];
            try {
                const playersData = JSON.parse(
                    Array.isArray(players) ? players[0] : players
                );

                if (Array.isArray(playersData)) {
                    parsedPlayers = playersData;
                } else if (typeof playersData === "object" && playersData !== null) {
                    parsedPlayers = Object.entries(playersData).map(
                        ([userId, playerData]) => {
                            const player = playerData as PlayerData;
                            return {
                                userId: userId,
                                username: player.name || player.username || "Unknown Player",
                                avatar:
                                    typeof player.avatar === "number"
                                        ? player.avatar
                                        : parseInt(String(player.avatar)) || 0,
                                score:
                                    typeof player.score === "number"
                                        ? player.score
                                        : parseInt(String(player.score)) || 0,
                            };
                        }
                    );
                } else {
                    throw new Error("Invalid players data format");
                }
            } catch (parseError) {
                console.error("Error parsing players data:", parseError);

                parsedPlayers = [
                    {
                        userId: currentUserId,
                        username: "You",
                        avatar: 0,
                        score: 0,
                    },
                ];
            }

            if (!Array.isArray(parsedPlayers) || parsedPlayers.length === 0) {
                parsedPlayers = [
                    {
                        userId: currentUserId,
                        username: "You",
                        avatar: 0,
                        score: 0,
                    },
                ];
            }

            const processedPlayers: BattlePlayer[] = parsedPlayers.map(
                (player: any, index: number) => ({
                    userId: player.userId || `player_${index}`,
                    username: player.name || player.username || "Unknown Player",
                    avatar:
                        typeof player.avatar === "number"
                            ? player.avatar
                            : parseInt(String(player.avatar)) || 0,
                    score:
                        typeof player.score === "number"
                            ? player.score
                            : parseInt(String(player.score)) || 0,
                })
            );

            // Sort players by score (highest first)
            processedPlayers.sort((a, b) => b.score - a.score);

            // Find current user's rank and score
            let userIndex = processedPlayers.findIndex(
                (p) =>
                    p.userId ===
                    (Array.isArray(currentUserId) ? currentUserId[0] : currentUserId)
            );

            if (userIndex === -1) {
                processedPlayers.push({
                    userId: Array.isArray(currentUserId)
                        ? currentUserId[0]
                        : currentUserId,
                    username: "You",
                    avatar: 0,
                    score: 0,
                });
                processedPlayers.sort((a, b) => b.score - a.score);
                userIndex = processedPlayers.findIndex(
                    (p) =>
                        p.userId ===
                        (Array.isArray(currentUserId) ? currentUserId[0] : currentUserId)
                );
            }

            const userRank = userIndex + 1;
            const userScore = processedPlayers[userIndex].score;

            setBattleData({
                players: processedPlayers,
                totalQuestions:
                    parseInt(
                        Array.isArray(totalQuestions)
                            ? totalQuestions[0]
                            : totalQuestions || "0"
                    ) || 0,
                userRank,
                userScore,
                isValid: true,
            });
        } catch (error) {
            console.error("Error validating battle data:", error);

            setBattleData({
                players: [
                    {
                        userId: Array.isArray(currentUserId)
                            ? currentUserId[0]
                            : currentUserId,
                        username: "You",
                        avatar: 0,
                        score: 0,
                    },
                ],
                totalQuestions:
                    parseInt(
                        Array.isArray(totalQuestions)
                            ? totalQuestions[0]
                            : totalQuestions || "0"
                    ) || 0,
                userRank: 1,
                userScore: 0,
                isValid: true,
            });
        }
    }, [roomId, players, currentUserId, totalQuestions]);

    // Load user data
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

    // Play victory sound once
    useFocusEffect(
        useCallback(() => {
            if (
                battleData.isValid &&
                battleData.userRank === 1 &&
                !soundPlayed.current
            ) {
                soundPlayed.current = true;
                SoundManager.playSound("victorySoundEffect").catch(() => { });
            }

            return () => {
                // Don't stop sound on unfocus
            };
        }, [battleData.isValid, battleData.userRank])
    );

    // Enhanced back button handling
    useFocusEffect(
        useCallback(() => {
            const onBackPress = () => {
                if (!hasNavigatedAway.current && !isNavigating) {
                    handleHomeNavigation();
                }
                return true; // Always prevent default back action
            };

            const backHandler = BackHandler.addEventListener(
                "hardwareBackPress",
                onBackPress
            );
            return () => backHandler.remove();
        }, [isNavigating])
    );

    const handleHomeNavigation = useCallback(async () => {
        if (isNavigating || hasNavigatedAway.current) return;

        hasNavigatedAway.current = true;
        setIsNavigating(true);

        try {
            const roomIdStr = Array.isArray(roomId) ? roomId[0] : roomId;
            const userIdStr = Array.isArray(currentUserId)
                ? currentUserId[0]
                : currentUserId;

            isVoluntaryLeave.current = true;

            // Navigate immediately — don't make the user wait for cleanup
            router.replace("/user/home");

            // Run cleanup in the background (non-blocking)
            removePlayerFromRoom()
                .then(() => performLocalCleanup())
                .then(() => checkIfLastPlayerOnScreen())
                .then(({ total }) => { if (total === 0) performFirebaseCleanup(); })
                .catch((err) => console.warn("[BattleResults] Background cleanup error:", err));
        } catch (error) {
            console.warn("[BattleResults] Navigation cleanup error:", error);
            router.replace("/user/home");
        } finally {
            setIsNavigating(false);
        }
    }, [
        removePlayerFromRoom,
        performLocalCleanup,
        checkIfLastPlayerOnScreen,
        performFirebaseCleanup,
        roomId,
        currentUserId,
    ]);

    const handleRematch = useCallback(async () => {
        if (isNavigating || hasNavigatedAway.current) return;
        setIsNavigating(true);

        try {
            const roomIdStr = normalizeRoomId(roomId);
            const userIdStr = normalizeRoomId(currentUserId);
            const mode = Array.isArray(battleMode) ? battleMode[0] : (battleMode || 'random');

            if (!roomIdStr || !userIdStr) {
                router.replace("/user/multiplayer-mode-selection");
                return;
            }

            isVoluntaryLeave.current = true;

            const isRandomBattle = mode === 'random' || roomState.roomData?.matchmakingRoom === true;
            if (isRandomBattle) {
                hasNavigatedAway.current = true;
                (async () => {
                    try {
                        await removePlayerFromRoom();
                        await performLocalCleanup();
                        const { total } = await checkIfLastPlayerOnScreen();
                        if (total === 0) performFirebaseCleanup().catch(console.warn);
                    } catch (e) { console.warn('Rematch cleanup error', e); }
                })();
                router.replace({
                    pathname: '/user/battle-room',
                    params: {
                        searching: 'true', isHost: 'true', forceComputer: 'true', isRandomRematch: 'true',
                        rematchKey: Date.now().toString(),
                    },
                });
                return;
            }

            // ── Room mode ──
            // FIX: Fallback to params.isHost if currentRoom data drops hostId mid-cleanup
            const { data: currentRoom } = await getRoomData(roomIdStr);
            const isHostPlayer = currentRoom?.hostId === userIdStr || params?.isHost === "true";

            if (isHostPlayer) {
                const { newRoomId } = await battleManager.createRematchRoom(roomIdStr);
                hasNavigatedAway.current = true;

                if (roomListener.current) {
                    roomListener.current();
                    roomListener.current = null;
                }

                router.replace({
                    pathname: "/user/battle-room",
                    params: {
                        roomId: newRoomId,
                        isHost: "true",
                        battleMode: "room",
                    },
                });
                setTimeout(() => {
                    removePlayerFromRoom().catch(console.warn);
                    // Removed performLocalCleanup() here to prevent wiping battleManager state 
                    // right as the new room is mounting, which caused the frozen/crash state.
                    localCleanupDone.current = true;
                }, 0);
            } else {
                // Guest: check if host already created it
                const freshRoom = await getRoomData(roomIdStr).catch(() => null);
                const rematchRoomId = freshRoom?.data?.rematchRoomId || roomState.roomData?.rematchRoomId;

                if (rematchRoomId) {
                    // Disconnect from old room so we cleanly enter the new one
                    await updatePlayer(roomIdStr, userIdStr, {
                        onResultsScreen: false,
                        connected: false,
                        inBattle: false,
                        ready: false,
                        lastActivity: Date.now(),
                    }).catch(console.warn);

                    hasNavigatedAway.current = true;
                    if (roomListener.current) {
                        roomListener.current();
                        roomListener.current = null;
                    }
                    router.replace({
                        pathname: "/user/battle-room",
                        params: {
                            roomId: rematchRoomId,
                            isHost: "false",
                            battleMode: "room",
                        },
                    });
                    return;
                }

                // If not created yet, show an alert and stop loading
                setIsNavigating(false);
                isVoluntaryLeave.current = false;
                Alert.alert(
                    "Waiting for Host",
                    "The host hasn't started the rematch yet. Please wait for them to initiate it, then try again."
                );
            }
        } catch (error) {
            console.error("Rematch failed:", error);
            router.replace("/user/multiplayer-mode-selection");
        } finally {
            if (!hasNavigatedAway.current) {
                setIsNavigating(false);
            }
        }
    }, [
        battleMode, isNavigating, roomId, currentUserId, roomState.roomData,
        removePlayerFromRoom, performLocalCleanup, checkIfLastPlayerOnScreen, performFirebaseCleanup,
    ]);

    // **Cleanup on unmount with proper sequencing**
    useEffect(() => {
        return () => {
            isUnmounting.current = true;

            // Stop sound only on actual unmount
            if (soundPlayed.current) {
                SoundManager.stopSound("victorySoundEffect").catch(() => { });
                soundPlayed.current = false;
            }

            // Remove room listener immediately
            if (roomListener.current) {
                roomListener.current();
                roomListener.current = null;
            }

            // Only run cleanup if we haven't already navigated away
            if (!hasNavigatedAway.current) {
                // Async cleanup without blocking unmount
                const cleanupAsync = async () => {
                    try {
                        await removePlayerFromRoom();
                        await performLocalCleanup();

                        // Check if room cleanup needed
                        setTimeout(async () => {
                            try {
                                const { total } = await checkIfLastPlayerOnScreen();
                                if (total === 0) {
                                    await performFirebaseCleanup();
                                }
                            } catch (error) {
                                console.error("[Unmount] Cleanup error:", error);
                            }
                        }, 1000);
                    } catch (error) {
                        console.error("[Unmount] Async cleanup error:", error);
                    }
                };

                cleanupAsync();
            }
        };
    }, [
        removePlayerFromRoom,
        performLocalCleanup,
        checkIfLastPlayerOnScreen,
        performFirebaseCleanup,
    ]);

    // Render functions remain the same...
    const renderProfileImages = () => {
        if (!battleData.isValid || battleData.players.length === 0) return null;

        const elements = [];
        battleData.players.forEach((player, index) => {
            elements.push(
                <View key={`player-${player.userId}`} className="items-center">
                    <View className="rounded-full bg-gray-300 dark:bg-gray-600 items-center justify-center border-2 border-primary">
                        <Image
                            source={avatarImages(player.avatar)}
                            className="w-full h-full rounded-full"
                            style={{ width: 48, height: 48 }}
                            resizeMode="cover"
                        />
                    </View>
                    <Text className="text-xs mt-1 text-center max-w-16 text-gray-700 dark:text-gray-300" numberOfLines={1}>
                        {player.username}
                    </Text>
                </View>
            );

            if (index < battleData.players.length - 1) {
                elements.push(
                    <View key={`sword-${index}`} className="items-center justify-center">
                        <Image
                            source={require("../../assets/icons/swords.png")}
                            style={{ width: 12, height: 12 }}
                            tintColor={isDark ? "#FF8C5A" : "#F05A2A"}
                        />
                    </View>
                );
            }
        });

        return (
            <View className="flex-row items-center justify-center space-x-2 mb-4">
                {elements}
            </View>
        );
    };

    const getMotivationalQuote = () => {
        const quotes = [
            "Victory is earned through sharp minds!",
            "Every battle makes you stronger!",
            "Second place is just the first step to first!",
            "Keep fighting, greatness awaits!",
            "Math battles build champions!",
        ];
        if (battleData.userRank === 1) return quotes[0];
        if (battleData.userRank === 2) return quotes[1];
        if (battleData.userRank === 3) return quotes[2];
        if (battleData.userRank <= battleData.players.length / 2) return quotes[3];
        return quotes[4];
    };

    const getShareMessage = () => {
        const shareMessage = `${shareConfig.additionalText}
  
  🏆 I ranked #${battleData.userRank} with ${battleData.userScore
            } points in a math battle!
  "${getMotivationalQuote()}"
  
  🎯 Use my referral code: ${userData.username.toUpperCase()}
  👆 Get bonus points when you sign up!
  
  ${shareConfig.playStoreLink}
  
  ${shareConfig.downloadText}
  
  ${shareConfig.hashtags}`;

        return shareMessage;
    };

    const shareImageAndText = async () => {
        setIsSharing(true);
        try {
            if (!viewShotRef.current) throw new Error("ViewShot ref not available");

            // Capture the screenshot with better options
            const uri = await viewShotRef.current.capture();

            if (!uri) {
                throw new Error("Failed to capture screenshot");
            }

            // Create a proper file in the app's document directory
            const timestamp = Date.now();
            const fileName = `tezmaths_battle_${timestamp}.png`;
            const fileUri = `${FileSystem.documentDirectory}${fileName}`;

            // Copy to permanent location
            await FileSystem.copyAsync({
                from: uri,
                to: fileUri,
            });

            // Verify file exists
            const fileInfo = await FileSystem.getInfoAsync(fileUri);
            if (!fileInfo.exists) {
                throw new Error("Failed to save screenshot");
            }

            // Share using the file URI directly (NOT base64)
            const shareOptions = {
                title: "TezMaths Battle Results",
                message: getShareMessage(),
                url: fileUri,
                type: "image/png",
                filename: fileName, // Add filename
            };

            await Share.open(shareOptions);

            // Optional: Clean up after successful share (with delay)
            setTimeout(() => {
                FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(
                    console.warn
                );
            }, 10000); // Clean up after 10 seconds
        } catch (error: any) {
            if (error.message === "User did not share") {
                // User cancelled — not an error, just ignore
            } else {
                console.warn("Share error:", error.message);
                Alert.alert(
                    "Sharing failed",
                    `Error: ${error.message}\n\nTry again or check your device permissions.`
                );
            }
        } finally {
            setIsSharing(false);
        }
    };

    // Loading state
    if (!isDataLoaded || !battleData.isValid) {
        return (
            <View className="flex-1 bg-background dark:bg-dark-bg justify-center items-center">
                <ActivityIndicator size="large" color="#FF5A1F" />
                <Text className="text-lg mt-4 text-text-primary dark:text-dark-text-primary">Opening results...</Text>
            </View>
        );
    }

    return (
        <ScrollView
            className="bg-background dark:bg-dark-bg"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ flexGrow: 1 }}
            showsVerticalScrollIndicator={false}
        >
            <View className="flex-1 bg-background dark:bg-dark-bg justify-center items-center p-4">
                <View className="w-full items-center">
                    <ViewShot
                        ref={viewShotRef}
                        options={{
                            format: "png",
                            quality: 0.9,
                            result: "tmpfile",
                            snapshotContentContainer: false,
                        }}
                        style={{ backgroundColor: isDark ? "#080D14" : "#FFFDFB" }}
                    >
                        <View
                            collapsable={false}
                            className="bg-surface-alt dark:bg-dark-surface border-4 border-border-warm dark:border-dark-elevated p-4 rounded-3xl shadow-xl w-full"
                            style={{
                                shadowColor: "#000",
                                shadowOffset: { width: 0, height: 4 },
                                shadowOpacity: 0.3,
                                shadowRadius: 4.65,
                                elevation: 8,
                            }}
                        >
                            <Text className="text-3xl font-bold text-text-primary dark:text-dark-text-primary text-center mb-6">
                                Battle With Friends
                            </Text>

                            <View className="mb-6">
                                <Text className="text-2xl font-bold text-center text-text-primary dark:text-dark-text-primary">
                                    {battleData.userRank === 1
                                        ? "🏆 You Won!"
                                        : `You Ranked #${battleData.userRank}`}
                                </Text>
                                <Text className="text-xl text-center text-primary">
                                    Your Score: {battleData.userScore} pts
                                </Text>
                                <Text className="text-lg text-center italic mt-2 text-text-secondary dark:text-dark-text-secondary">
                                    "{getMotivationalQuote()}"
                                </Text>
                            </View>

                            {renderProfileImages()}

                            <Text className="text-2xl text-text-primary dark:text-dark-text-primary font-bold text-center mx-auto w-full mb-2">
                                Battle Score
                            </Text>

                            <ScrollView className="w-full mb-4">
                                {battleData.players.map((player, index) => (
                                    <View
                                        key={player.userId}
                                        className={`flex-row justify-between items-center w-full p-4 py-2 rounded-lg mb-2 bg-surface-warm dark:bg-dark-elevated ${player.userId === roomState.currentUserId
                                            ? "border-2 border-primary"
                                            : "border-transparent border-2"
                                            }`}
                                    >
                                        <Text className="text-xl font-bold text-text-primary dark:text-dark-text-primary">
                                            {index + 1}. {player.username}
                                            {player.userId === roomState.currentUserId ? " (You)" : ""}
                                        </Text>
                                        <Text className="text-xl text-primary">{player.score} pts</Text>
                                    </View>
                                ))}
                            </ScrollView>

                            <Text className="text-2xl mt-2 mb-2 font-black text-center text-white py-2 px-4 mx-auto bg-primary rounded-xl">
                                Download Now
                            </Text>

                            <View className="items-center mb-8 mt-3">
                                <Image source={logo} style={{ height: 30, width: 140 }} tintColor={isDark ? "#FFFFFF" : undefined} />
                                <Text className="text-text-secondary dark:text-dark-text-secondary text-center">
                                    Sharpen your speed, master your math!
                                </Text>
                            </View>
                        </View>
                    </ViewShot>


                    {/* Buttons */}
                    <View className="flex-row justify-between mt-5 w-full max-w-md gap-2">
                        <TouchableOpacity
                            className="py-3 px-4 border border-border-warm dark:border-gray-500 rounded-full flex-1"
                            onPress={handleHomeNavigation}
                            disabled={isNavigating}
                            activeOpacity={0.7}
                        >
                            <View className="flex-row items-center justify-center gap-2">

                                <Text className="font-black text-xl text-text-primary dark:text-dark-text-primary">Home</Text>
                                <Image
                                    source={require("../../assets/icons/home.png")}
                                    style={{ width: 18, height: 18 }}
                                    tintColor="#FF5A1F"
                                />

                            </View>
                        </TouchableOpacity>

                        <TouchableOpacity
                            className="py-3 px-4 bg-primary border border-primary rounded-full flex-1"
                            onPress={handleRematch}
                            disabled={isNavigating}
                            activeOpacity={0.7}
                        >
                            <View className="flex-row items-center justify-center gap-2">

                                <Text className="font-black text-xl text-white">Rematch</Text>

                            </View>
                        </TouchableOpacity>

                        <TouchableOpacity
                            className="py-3 px-4 border border-border-warm dark:border-gray-500 rounded-full flex-1"
                            onPress={shareImageAndText}
                            disabled={isSharing}
                            activeOpacity={0.7}
                        >

                            <View className="flex-row items-center justify-center gap-2">
                                <Text className="font-black text-xl text-text-primary dark:text-dark-text-primary">Share</Text>
                                <Image
                                    source={require("../../assets/icons/share.png")}
                                    style={{ width: 18, height: 18 }}
                                    tintColor="#FF5A1F"
                                />
                            </View>

                        </TouchableOpacity>
                    </View>

                    <Text className="text-primary text-base mt-3">
                        TezMaths - Sharpen Your Speed
                    </Text>
                </View>
            </View>
        </ScrollView>
    );
}
