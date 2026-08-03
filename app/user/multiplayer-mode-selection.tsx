import { FontAwesome } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Keyboard,
  ScrollView,
  Share,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import { auth } from "../../firebase/firebaseConfig";
import { BANNER_AD_UNIT_ID } from "../../utils/adService";
import { battleManager } from "../../utils/battleManager";
import {
  canPlayBattle,
  getBattleStats,
  incrementBattleCount
} from "../../utils/dailyLimitsUtils";
import { useAds } from "../../utils/adContext";
import { useTheme } from "../../contexts/ThemeContext";

// ─── Subscription flag ────────────────────────────────────────────────────────
// Set to true for subscribers to skip ads. Wire up real logic later.
const IS_SUBSCRIBED = false;

export default function MultiplayerModeSelection() {
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();
  const params = useLocalSearchParams();
  const autoRandomMatch = params.autoRandomMatch === "true";

  // State management
  const [randomMode, setRandomMode] = useState({
    searching: false,
    countdown: 0,
  });

  const [quizCodeMode, setQuizCodeMode] = useState({
    visible: false,
    code: "",
    joining: false,
  });

  const [createRoomMode, setCreateRoomMode] = useState<{
    visible: boolean;
    name: string;
    creating: boolean;
    roomId: string;
    roomCode: string;
    players: Record<string, { name: string }>;
  }>({
    visible: false,
    name: "",
    creating: false,
    roomId: "",
    roomCode: "",
    players: {},
  });

  const [isLoading, setIsLoading] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // Battle limits state
  const [battleStats, setBattleStats] = useState({
    remainingCount: -1,
    todayCount: 0,
    limit: 3,
    isPremium: false,
    lastReset: 0,
    lockType: "limit" as "free" | "ad-watch" | "subscription" | "limit",
    isOpen: true,
  });

  // Use REF instead of state for operation tracking to avoid re-render loops
  const operationRef = useRef(false);
  const roomListenerRef = useRef<(() => void) | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Load battle stats on mount
  useEffect(() => {
    loadBattleStats();
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadBattleStats();
      // Only reset stale spinner state when NOT in auto-rematch flow.
      // During rematch, handleAutoRandomMatch manages its own state.
      if (!autoRandomMatch) {
        setRandomMode({ searching: false, countdown: 0 });
        setIsLoading(false);
        operationRef.current = false;
        if (countdownIntervalRef.current) {
          clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }
      }
    }, [autoRandomMatch])
  );

  const loadBattleStats = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return null;

      // Load featureLocks/battle from REST API (server-cached, zero Firebase reads)
      // Cache indefinitely on device — only invalidated when admin changes config
      const LOCK_CACHE_KEY = "featureLocks_battle";

      let lockConfig: any = null;
      try {
        const cachedLock = await AsyncStorage.getItem(LOCK_CACHE_KEY);
        if (cachedLock) {
          lockConfig = JSON.parse(cachedLock);
        }
      } catch {}

      if (!lockConfig) {
        // Fetch from REST API (served from server memory cache — 0 Firebase reads)
        try {
          const { contentApi } = await import("../../utils/contentApi");
          const appConfig = await contentApi.getAppConfig();
          if (appConfig?.featureLocks?.battle) {
            lockConfig = appConfig.featureLocks.battle;
          }
        } catch {}

        // If API also fails, use safe defaults
        if (!lockConfig) {
          lockConfig = { lockType: "limit", freeLimit: 3 };
        }

        // Persist indefinitely — updated on demand via admin action
        AsyncStorage.setItem(LOCK_CACHE_KEY, JSON.stringify(lockConfig)).catch(() => {});
      }

      const lockType = lockConfig.lockType || "limit";
      const freeLimit = lockConfig.freeLimit || 3;

      if (lockType === "free") {
        const newStats = {
          remainingCount: -1,
          todayCount: 0,
          limit: freeLimit,
          isPremium: false,
          lastReset: 0,
          lockType: "free" as const,
          isOpen: true,
        };
        setBattleStats(newStats);
        return newStats;
      }

      if (lockType === "subscription") {
        const stats = await getBattleStats(user.uid);
        const newStats = {
          ...stats,
          lockType: "subscription" as const,
          isOpen: stats.isPremium,
        };
        setBattleStats(newStats);
        return newStats;
      }

      // "limit" type
      const stats = await getBattleStats(user.uid, freeLimit);
      const newStats = {
        ...stats,
        limit: freeLimit,
        lockType: "limit" as const,
        isOpen: stats.isPremium || stats.remainingCount > 0,
      };
      setBattleStats(newStats);
      return newStats;
    } catch (error) {
      console.error("Error loading battle stats:", error);
      return null;
    }
  };
  // Reset function
  const resetAllStates = useCallback(() => {
    setRandomMode({ searching: false, countdown: 0 });
    setQuizCodeMode({ visible: false, code: "", joining: false });
    setCreateRoomMode({
      visible: false,
      name: "",
      creating: false,
      roomId: "",
      roomCode: "",
      players: {},
    });
    setIsLoading(false);
    Keyboard.dismiss();
  }, []);

  const handleRandomMatch = useCallback(() => {
    if (operationRef.current || randomMode.searching) return
    const user = auth.currentUser
    if (!user?.uid) { Alert.alert('Authentication Error', 'Please sign in to play'); return }

    // Use cached stats — no async round-trip before navigating, making button feel instant.
    // Stats are refreshed on every screen focus, so they're always fresh enough.
    if (!battleStats.isOpen && battleStats.remainingCount >= 0) {
      if (battleStats.lockType === 'subscription') {
        Alert.alert('Subscription Required', 'Random Battle requires an active subscription.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Subscribe Now', onPress: () => router.push('/user/subscription') },
        ])
      } else {
        Alert.alert('Daily Limit Reached', `You've used all ${battleStats.limit} free battles today.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Subscribe Now', onPress: () => router.push('/user/subscription') },
        ])
      }
      return
    }

    // Navigate instantly
    operationRef.current = true;
    setIsLoading(true);
    setRandomMode({ searching: true, countdown: 0 });
    router.replace({
      pathname: '/user/battle-room',
      params: { searching: 'true', isHost: 'true', isRandomRematch: 'false', forceComputer: 'true' },
    });
    setTimeout(() => { operationRef.current = false; }, 500);
  }, [randomMode.searching, router, battleStats])

  useEffect(() => {
    if (autoRandomMatch) {
      // Show Connecting UI immediately — handleAutoRandomMatch fires after jitter
      setIsLoading(true);
      setRandomMode({ searching: true, countdown: 0 });
    } else {
      const resetBattleState = async () => {
        try {
          await battleManager.resetUserBattleState();
        } catch (error) {
          console.warn("Error resetting battle state:", error);
        }
      };
      resetBattleState();
      resetAllStates();
    }
  }, []);

  const handleRandomMatchRef = useRef<() => void>(handleRandomMatch);
  handleRandomMatchRef.current = handleRandomMatch;

  // ── Auto-rematch: skip stats check — user just played, they're already eligible ──
  const autoMatchTriggered = useRef(false);

  const handleAutoRandomMatch = useCallback(() => {
    if (operationRef.current) return
    const user = auth.currentUser
    if (!user?.uid) { Alert.alert('Authentication Error', 'Please sign in to play'); return }

    // Use cached stats — same reasoning as handleRandomMatch
    if (!battleStats.isOpen && battleStats.remainingCount >= 0) {
      if (battleStats.lockType === 'subscription') {
        Alert.alert('Subscription Required', 'Random Battle requires an active subscription.', [
          { text: 'Cancel', style: 'cancel', onPress: () => router.replace('/user/home') },
          { text: 'Subscribe Now', onPress: () => router.push('/user/subscription') },
        ])
      } else {
        Alert.alert('Daily Limit Reached', `You've used all ${battleStats.limit} free battles today.`, [
          { text: 'OK', style: 'cancel', onPress: () => router.replace('/user/home') },
          { text: 'Subscribe Now', onPress: () => router.push('/user/subscription') },
        ])
      }
      return
    }

    // Navigate instantly
    operationRef.current = true
    router.replace({
      pathname: '/user/battle-room',
      params: { searching: 'true', isHost: 'false', isRandomRematch: 'true', forceComputer: 'true' },
    })
    setTimeout(() => { operationRef.current = false }, 500)
  }, [router, battleStats])

  const handleAutoRandomMatchRef = useRef<() => void>(handleAutoRandomMatch);
  handleAutoRandomMatchRef.current = handleAutoRandomMatch;

  useEffect(() => {
    if (!autoRandomMatch || autoMatchTriggered.current) return;
    autoMatchTriggered.current = true;
    const jitter = 500 + Math.floor(Math.random() * 1000);
    const timer = setTimeout(() => {
      handleAutoRandomMatchRef.current?.();
    }, jitter);
    return () => clearTimeout(timer);
  }, [autoRandomMatch]);

  // Cancel Random Search
  const handleCancelRandomSearch = useCallback(async () => {
    await battleManager.resetUserBattleState();

    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }

    setRandomMode({ searching: false, countdown: 0 });
    setIsLoading(false);
    operationRef.current = false;
  }, []);

  // Quiz Code Input Handler
  const handleQuizCodeInput = useCallback((text) => {
    const cleanCode = text
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 8);
    setQuizCodeMode((prev) => ({ ...prev, code: cleanCode }));
  }, []);

  const handleJoinQuizCode = useCallback(async () => {
    const { code } = quizCodeMode;

    if (code.length < 4) {
      Alert.alert(
        "Invalid Code",
        "Please enter a valid quiz code (minimum 4 characters)"
      );
      return;
    }

    if (quizCodeMode.joining) return;

    // Check if blocked from this room
    const rid = code.toUpperCase();
    let blockedRooms = [];
    try {
      blockedRooms = JSON.parse(
        (await AsyncStorage.getItem("blockedRooms")) || "[]"
      );
    } catch (e) { }
    if (blockedRooms.includes(rid)) {
      Alert.alert("Blocked", "You cannot join this battle again.");
      setQuizCodeMode((prev) => ({ ...prev, joining: false }));
      return;
    }

    setQuizCodeMode((prev) => ({ ...prev, joining: true }));

    try {
      const { roomId } = await battleManager.joinRoom(code);

      resetAllStates();
      router.replace(`/user/battle-room?roomId=${roomId}&isHost=false`);
    } catch (error) {
      console.error("Join room failed:", error);

      let errorMessage = "Failed to join room";
      if (error.message.includes("not found")) {
        errorMessage = "Room code not found or expired";
      } else if (error.message.includes("full")) {
        errorMessage = "Room is full";
      } else if (error.message.includes("playing")) {
        errorMessage = "Game already in progress";
      }

      Alert.alert("Cannot Join Room", errorMessage);
    } finally {
      setQuizCodeMode((prev) => ({ ...prev, joining: false }));
    }
  }, [quizCodeMode.code, quizCodeMode.joining, router]);

  // Create Room Handler
  // Create Room Handler — creates room then immediately navigates to battle-room
  // (room code display, player list, and Start Battle are all handled in battle-room.tsx)
  const handleCreateRoom = useCallback(async () => {
    if (createRoomMode.creating) return;

    const user = auth.currentUser;
    if (!user?.uid) {
      Alert.alert("Authentication Error", "Please sign in to create a room");
      return;
    }

    setCreateRoomMode((prev) => ({ ...prev, creating: true }));

    try {
      const roomName = createRoomMode.name.trim() || "Battle Room";
      const roomData = await battleManager.createRoom(roomName, 4);

      if (!roomData?.roomId) {
        throw new Error("Invalid room data received");
      }

      // Navigate immediately — battle-room handles room code display, player list, and start
      resetAllStates();
      router.replace({
        pathname: "/user/battle-room",
        params: { roomId: roomData.roomId, isHost: "true" },
      });
    } catch (error) {
      console.error("Create room failed:", error);
      setCreateRoomMode((prev) => ({ ...prev, creating: false }));
      const errorMessage = error.message?.includes("auth")
        ? "Authentication error. Please sign in again."
        : "Failed to create room. Please try again.";
      Alert.alert("Room Creation Failed", errorMessage);
    }
  }, [createRoomMode.creating, createRoomMode.name, router]);

  // Start Battle
  const handleStartBattle = useCallback(async () => {
    const playerCount = Object.keys(createRoomMode.players).length;

    if (playerCount < 2) {
      Alert.alert("Need More Players", "Wait for at least 2 players to join");
      return;
    }

    try {
      await battleManager.startBattle(createRoomMode.roomId);
    } catch (error) {
      console.error("Start battle failed:", error);
      Alert.alert("Start Battle Failed", error.message || "Please try again");
    }
  }, [createRoomMode.players, createRoomMode.roomId]);

  // Share Room
  const handleShareRoom = useCallback(async () => {
    try {
      const message = `🎮 Join my TezMaths Battle Room!\n\n🔑 Room Code: ${createRoomMode.roomCode}\n\nOpen the app and enter the code to join. Let's battle it out! 🚀`;
      await Share.share({ message });
    } catch (error) {
      console.error("Share failed:", error);
      Alert.alert("Share Failed", "Could not share room details.");
    }
  }, [createRoomMode.roomCode]);

  // Mode switchers
  const showQuizCodeMode = useCallback(() => {
    setRandomMode({ searching: false, countdown: 0 });
    setCreateRoomMode({
      visible: false,
      name: "",
      creating: false,
      roomId: "",
      roomCode: "",
      players: {},
    });
    setQuizCodeMode((prev) => ({ ...prev, visible: true }));
  }, []);

  const showCreateRoomMode = useCallback(() => {
    setRandomMode({ searching: false, countdown: 0 });
    setQuizCodeMode({
      visible: false,
      code: "",
      joining: false,
    });
    setCreateRoomMode((prev) => ({ ...prev, visible: true }));
  }, []);

  // Cancel mode
  const cancelMode = useCallback(() => {
    resetAllStates();

    if (roomListenerRef.current) {
      roomListenerRef.current();
      roomListenerRef.current = null;
    }
  }, []);

  // Cleanup on unmount only
  useEffect(() => {
    return () => {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
      }
      if (roomListenerRef.current) {
        roomListenerRef.current();
      }
      operationRef.current = false;
      autoMatchTriggered.current = false;
    };
  }, []);

  // Back handler
  useEffect(() => {
    const backAction = () => {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
      }
      if (roomListenerRef.current) {
        roomListenerRef.current();
      }
      operationRef.current = false;
      router.replace("/user/home");
      return true;
    };

    const backHandler = BackHandler.addEventListener(
      "hardwareBackPress",
      backAction
    );
    return () => backHandler.remove();
  }, [router]);

  // Keyboard listeners
  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardHeight(300);
    });

    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  return (
    <View className="flex-1 bg-white dark:bg-dark-bg">
      <LinearGradient
        colors={isDark ? ["#1A1A2E", "#25253A"] : ["#F05A2A", "#E04010"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginTop: 20 }}
      >
        <View className="px-4 py-4">
          <View className="flex-row justify-center items-center gap-2">
            <Image
              source={require("../../assets/icons/swords.png")}
              style={{ width: 24, height: 24 }}
              tintColor={isDark ? "#F05A2A" : "#FFFFFF"}
            />
            <Text className="text-white text-3xl font-black">Battle Mode</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        className="bg-white dark:bg-dark-bg"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom: keyboardHeight > 0 ? keyboardHeight : 100,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View className="px-5 py-6">
          <View className="flex-col justify-center items-center mb-0">
            <Text className="text-custom-purple dark:text-purple-300 text-3xl font-black text-center">
              Choose Your Battle Mode!
            </Text>
            <Text className="text-custom-purple dark:text-purple-300 text-center text-base mt-3 italic leading-6">
              Experience competitive math battles with players worldwide.
              Challenge yourself and climb the leaderboard!
            </Text>
          </View>
        </View>

        <View className="px-5 flex flex-col gap-6">
          {/* Random Player Mode */}
          <View className="bg-white dark:bg-dark-surface rounded-2xl border border-black dark:border-dark-border overflow-hidden">
            <View className="w-full h-8 bg-primary"></View>
            <View className="p-6 py-4 flex flex-col items-center gap-5">
              <View className="flex flex-col items-center gap-2">
                <Text className="text-2xl text-custom-purple dark:text-purple-300 font-black">
                  Random Player
                </Text>
                <Text className="text-sm text-center text-custom-purple dark:text-purple-300 leading-5">
                  Get matched with a random opponent for an exciting battle!
                  Quick and competitive.
                </Text>
              </View>

              {/* BATTLE LIMIT INDICATOR */}
              {!battleStats.isPremium && battleStats.remainingCount >= 0 && (
                <View className={`w-full px-4 py-3 rounded-xl ${battleStats.remainingCount === 0 ? 'bg-red-50 border-2 border-red-300' : 'bg-light-orange border-2 border-orange-300'
                  }`}>
                  <View className="flex-row items-center justify-center gap-2">
                    <FontAwesome
                      name={battleStats.remainingCount === 0 ? "lock" : "bolt"}
                      size={16}
                      color={battleStats.remainingCount === 0 ? "#DC2626" : "#F97316"}
                    />
                    <Text className={`font-bold text-sm ${battleStats.remainingCount === 0 ? 'text-red-600' : 'text-orange-600'
                      }`}>
                      {battleStats.remainingCount === 0
                        ? "Daily Limit Reached!"
                        : `Free Battles Today: ${battleStats.remainingCount}/${battleStats.limit}`
                      }
                    </Text>
                  </View>
                  {battleStats.remainingCount === 0 && (
                    <TouchableOpacity
                      className="mt-2 py-2 bg-orange-500 rounded-lg"
                      onPress={() => router.push("/user/subscription")}
                    >
                      <Text className="text-white text-center font-bold text-xs">
                        Subscribe for Unlimited Battles
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {battleStats.isPremium && (
                <View className="w-full px-4 py-3 rounded-xl bg-purple-50 border-2 border-purple-300">
                  <View className="flex-row items-center justify-center gap-2">
                    <FontAwesome name="star" size={16} color="#9333EA" />
                    <Text className="font-bold text-sm text-custom-purple dark:text-purple-300">
                      Premium: Unlimited Battles
                    </Text>
                  </View>
                </View>
              )}

              {!randomMode.searching ? (
                <TouchableOpacity
                  onPress={handleRandomMatch}
                  disabled={isLoading || !battleStats.isOpen}
                  className="w-full"
                >
                  <LinearGradient
                    colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{
                      borderRadius: 12,
                      overflow: "hidden",
                      opacity: (isLoading || !battleStats.isOpen) ? 0.5 : 1,
                    }}
                  >
                    <View className="py-4 px-8">
                      <Text className="text-white font-bold text-lg text-center">
                        {!battleStats.isOpen ? "Locked" : "Find Random Battle"}
                      </Text>
                    </View>
                  </LinearGradient>
                </TouchableOpacity>
              ) : (
                <View className="flex flex-col items-center gap-4">
                  <ActivityIndicator size="large" color={isDark ? "#B84C8A" : "#76184F"} />
                  <Text className="text-custom-purple dark:text-purple-300 font-bold text-lg">Connecting...</Text>
                  <TouchableOpacity
                    className="px-6 py-3 bg-custom-gray dark:bg-gray-700 rounded-lg"
                    onPress={handleCancelRandomSearch}
                    disabled={isLoading}
                  >
                    <Text className="text-custom-purple dark:text-purple-300 font-bold">Cancel</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>

          {/* Quiz Code Mode */}
          <View className="bg-white dark:bg-dark-surface rounded-2xl border border-black dark:border-dark-border overflow-hidden">
            <View className="w-full h-8 bg-primary"></View>
            <View className="p-6 py-4 flex flex-col items-center gap-5">
              <View className="flex-col items-center gap-2">
                <Text className="text-2xl text-custom-purple dark:text-purple-300 font-black">
                  Quiz Code
                </Text>
                <Text className="text-sm text-center text-custom-purple dark:text-purple-300 leading-5">
                  Join a specific battle using a quiz code from your friend!
                  Perfect for private matches.
                </Text>
              </View>

              {!quizCodeMode.visible ? (
                <TouchableOpacity
                  onPress={showQuizCodeMode}
                  disabled={isLoading}
                  className="w-full"
                >
                  <LinearGradient
                    colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{
                      borderRadius: 12,
                      overflow: "hidden",
                      opacity: isLoading ? 0.7 : 1,
                    }}
                  >
                    <View className="py-4 px-8">
                      <Text className="text-white font-bold text-lg text-center">
                        Enter Quiz Code
                      </Text>
                    </View>
                  </LinearGradient>
                </TouchableOpacity>
              ) : (
                <View className="w-full flex flex-col gap-4">
                  <TextInput
                    className="border-2 border-custom-purple rounded-xl px-4 py-4 text-center text-lg font-bold text-black dark:text-gray-50 bg-light-orange dark:bg-gray-800"
                    placeholder="Enter Quiz Code"
                    placeholderTextColor={isDark ? "#9CA3AF" : "#000"}
                    value={quizCodeMode.code}
                    onChangeText={handleQuizCodeInput}
                    maxLength={8}
                    autoCapitalize="characters"
                    autoFocus={true}
                    returnKeyType="done"
                    onSubmitEditing={handleJoinQuizCode}
                    blurOnSubmit={true}
                    editable={!quizCodeMode.joining}
                  />
                  <View className="flex-row gap-3">
                    <TouchableOpacity
                      className="flex-1"
                      onPress={handleJoinQuizCode}
                      disabled={quizCodeMode.joining}
                    >
                      <LinearGradient
                        colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={{
                          borderRadius: 12,
                          overflow: "hidden",
                          opacity: quizCodeMode.joining ? 0.7 : 1,
                        }}
                      >
                        <View className="py-4 flex-row justify-center items-center gap-2">
                          {quizCodeMode.joining && (
                            <ActivityIndicator size="small" color="white" />
                          )}
                          <Text className="text-white font-bold text-base">
                            {quizCodeMode.joining
                              ? "Joining..."
                              : "Join Battle"}
                          </Text>
                        </View>
                      </LinearGradient>
                    </TouchableOpacity>
                    <TouchableOpacity
                      className="px-6 py-4 bg-custom-gray dark:bg-gray-700 rounded-xl"
                      onPress={cancelMode}
                      disabled={quizCodeMode.joining}
                    >
                      <Text className="text-custom-purple dark:text-purple-300 font-bold">
                        Cancel
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* Create Room Mode */}
          <View className="bg-white dark:bg-dark-surface rounded-2xl border border-black dark:border-dark-border overflow-hidden">
            <View className="w-full h-8 bg-primary"></View>
            <View className="p-6 py-4 flex flex-col items-center gap-5">
              <View className="flex flex-col items-center gap-2">
                <Text className="text-2xl text-custom-purple dark:text-purple-300 font-black">
                  🏠 Create Room
                </Text>
                <Text className="text-sm text-center text-custom-purple dark:text-purple-300 leading-5">
                  Create your own battle room and invite friends to join! Be the
                  host and control the game.
                </Text>
              </View>

              {!createRoomMode.visible ? (
                <TouchableOpacity
                  onPress={showCreateRoomMode}
                  disabled={isLoading}
                  className="w-full"
                >
                  <LinearGradient
                    colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={{
                      borderRadius: 12,
                      overflow: "hidden",
                      opacity: isLoading ? 0.7 : 1,
                    }}
                  >
                    <View className="py-4 px-8">
                      <Text className="text-white font-bold text-lg text-center">
                        Create New Room
                      </Text>
                    </View>
                  </LinearGradient>
                </TouchableOpacity>
              ) : (
                <View className="w-full flex flex-col gap-4">
                  <TextInput
                    className="border-2 border-custom-purple rounded-xl px-4 py-4 text-center text-lg text-black dark:text-gray-50 bg-light-orange dark:bg-gray-800"
                    placeholder="Enter Room Name (Optional)"
                    placeholderTextColor={isDark ? "#9CA3AF" : "#000"}
                    value={createRoomMode.name}
                    onChangeText={(text) =>
                      setCreateRoomMode((prev) => ({ ...prev, name: text }))
                    }
                    maxLength={20}
                    returnKeyType="done"
                    onSubmitEditing={handleCreateRoom}
                    blurOnSubmit={true}
                    editable={!createRoomMode.creating}
                  />

                  {/* Single create button — navigates straight to battle-room on success */}
                  <View className="flex-row gap-3">
                    <TouchableOpacity
                      className="flex-1"
                      onPress={handleCreateRoom}
                      disabled={createRoomMode.creating}
                    >
                      <LinearGradient
                        colors={isDark ? ["#2D1B00", "#1A1200"] : ["#F05A2A", "#E04010"]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={{
                          borderRadius: 12,
                          overflow: "hidden",
                          opacity: createRoomMode.creating ? 0.7 : 1,
                        }}
                      >
                        <View className="py-4 flex-row justify-center items-center gap-2">
                          {createRoomMode.creating && (
                            <ActivityIndicator size="small" color="white" />
                          )}
                          <Text className="text-white font-bold text-base">
                            {createRoomMode.creating ? "Creating..." : "Create Room"}
                          </Text>
                        </View>
                      </LinearGradient>
                    </TouchableOpacity>
                    <TouchableOpacity
                      className="px-6 py-4 bg-custom-gray dark:bg-gray-700 rounded-xl"
                      onPress={cancelMode}
                      disabled={createRoomMode.creating}
                    >
                      <Text className="text-custom-purple dark:text-purple-300 font-bold">Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* Banner Ad — hidden for subscribers */}
          {showAds && (
            <View className="items-center pb-4">
              <BannerAd
                unitId={BANNER_AD_UNIT_ID!}
                size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
                requestOptions={{ requestNonPersonalizedAdsOnly: true }}
              />
            </View>
          )}

        </View>
      </ScrollView >
    </View >
  );
}
