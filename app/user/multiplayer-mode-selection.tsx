import { FontAwesome, Ionicons } from "@expo/vector-icons";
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
import { useTheme } from "../../contexts/ThemeContext";
import { auth } from "../../firebase/firebaseConfig";
import { useAds } from "../../utils/adContext";
import { BANNER_AD_UNIT_ID } from "../../utils/adService";
import { battleManager } from "../../utils/battleManager";
import {
  getBattleStats
} from "../../utils/dailyLimitsUtils";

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
      } catch { }

      if (!lockConfig) {
        // Fetch from REST API (served from server memory cache — 0 Firebase reads)
        try {
          const { contentApi } = await import("../../utils/contentApi");
          const appConfig = await contentApi.getAppConfig();
          if (appConfig?.featureLocks?.battle) {
            lockConfig = appConfig.featureLocks.battle;
          }
        } catch { }

        // If API also fails, use safe defaults
        if (!lockConfig) {
          lockConfig = { lockType: "limit", freeLimit: 3 };
        }

        // Persist indefinitely — updated on demand via admin action
        AsyncStorage.setItem(LOCK_CACHE_KEY, JSON.stringify(lockConfig)).catch(() => { });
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
      params: {
        searching: 'true',
        isHost: 'true',
        isRandomRematch: 'false',
        forceComputer: 'true',
        rematchKey: Date.now().toString(),
      },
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
      params: {
        searching: 'true',
        isHost: 'false',
        isRandomRematch: 'true',
        forceComputer: 'true',
        rematchKey: Date.now().toString(),
      },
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
    <View className="flex-1 bg-background dark:bg-dark-bg">
      {/* Header Gradient */}
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
        className="h-[72px]"
      >
        <View className="flex-1 flex-row items-center px-5">
          <View className="w-[42px] h-[42px] rounded-full bg-white/15 border border-white/30 items-center justify-center mr-3">
            <Image
              source={require("../../assets/icons/swords.png")}
              style={{ width: 22, height: 22 }}
              tintColor="#FFFFFF"
            />
          </View>
          <Text className="text-white text-2xl font-bold tracking-tight">Battle Mode</Text>
        </View>
      </LinearGradient>

      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom: keyboardHeight > 0 ? keyboardHeight : 100,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Title Section */}
        <View className="px-5 pt-5 pb-3">
          <View className="flex-row justify-center items-center">
            <Text className="text-text-primary dark:text-dark-text-primary text-3xl font-black text-center">
              Choose Your{" "}
              <Text className="text-primary">Battle Mode!</Text>
            </Text>

          </View>
          <Text className="text-text-secondary dark:text-dark-text-secondary text-center text-sm mt-2 leading-[18px]">
            Experience competitive math battles with players worldwide.
            Challenge yourself and climb the leaderboard!
          </Text>
        </View>

        <View className="px-4 flex flex-col gap-4">

          {/* ─── RANDOM PLAYER CARD ─────────────────────────────────────── */}
          <View
            className="bg-surface dark:bg-dark-surface rounded-2xl border border-border-warm dark:border-dark-border overflow-hidden"
            style={{ shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: isDark ? 0.3 : 0.08, shadowRadius: 6, elevation: 3 }}
          >
            <View className="p-4 flex-row">
              {/* Icon — neutral circle with user */}
              <View className="w-[48px] h-[48px] rounded-xl bg-[#F4F4F5] dark:bg-[#151D27] items-center justify-center mr-3">
                <FontAwesome name="user" size={30}
                  color="#FF5A1F" />
              </View>
              {/* Content */}
              <View className="flex-1">
                <Text className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">
                  Random Player
                </Text>
                <Text className="text-sm text-text-secondary dark:text-dark-text-secondary mt-0.5 leading-[16px]">
                  Get matched with a random opponent for an exciting battle! Quick and competitive.
                </Text>
              </View>
            </View>

            {/* Battle Limit — full width pill */}
            {!battleStats.isPremium && battleStats.remainingCount >= 0 && (
              <View className={`mx-4 mb-3 px-4 py-2.5 rounded-xl flex-row items-center justify-center ${battleStats.remainingCount === 0
                ? "bg-error/10 dark:bg-error/20"
                : "bg-primary/10 dark:bg-primary/15"
                }`}>
                <FontAwesome
                  name={battleStats.remainingCount === 0 ? "lock" : "bolt"}
                  size={13}
                  color={battleStats.remainingCount === 0 ? "#EF4444" : "#FF6A00"}
                />
                <Text className={`ml-2 text-[12px] font-bold ${battleStats.remainingCount === 0 ? "text-error" : "text-primary"
                  }`}>
                  {battleStats.remainingCount === 0
                    ? "Daily Limit Reached!"
                    : `Free Battles Today: ${battleStats.remainingCount}/${battleStats.limit}`}
                </Text>
              </View>
            )}

            {battleStats.isPremium && (
              <View className="mx-4 mb-3 px-4 py-2.5 rounded-full bg-accent-purple/10 dark:bg-accent-purple/20 flex-row items-center justify-center">
                <FontAwesome name="star" size={13} color="#A21CAF" />
                <Text className="ml-2 text-[12px] font-bold text-accent-premium">
                  Premium: Unlimited Battles
                </Text>
              </View>
            )}

            {/* Button */}
            {!randomMode.searching ? (
              <TouchableOpacity
                onPress={handleRandomMatch}
                disabled={isLoading || !battleStats.isOpen}
                className="mx-4 mb-4"
                style={{ shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
              >
                <LinearGradient
                  colors={["#FF5A1F", "#FF6A00"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ borderRadius: 14, overflow: "hidden", height: 48, opacity: (isLoading || !battleStats.isOpen) ? 0.5 : 1 }}
                >
                  <View className="flex-1 px-5 flex-row items-center justify-between">
                    <View className="flex-1" />
                    <Text className="text-white font-bold text-base">
                      {!battleStats.isOpen ? "Locked" : "Find Random Battle"}
                    </Text>
                    <View className="flex-1 items-end">
                      {battleStats.isOpen && (
                        <View className="w-6 h-6 rounded-full bg-surface items-center justify-center">
                          <Ionicons name="arrow-forward" size={15} color="#FF7A00" />

                        </View>
                      )}
                    </View>
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            ) : (
              <View className="mx-4 mb-4 items-center gap-3">
                <ActivityIndicator size="large" color={isDark ? "#FF6A00" : "#FF5A1F"} />
                <Text className="text-primary font-bold text-sm">Connecting...</Text>
                <TouchableOpacity
                  className="px-5 py-2 bg-surface-alt dark:bg-dark-elevated rounded-lg"
                  onPress={handleCancelRandomSearch}
                  disabled={isLoading}
                >
                  <Text className="text-text-secondary dark:text-dark-text-secondary font-bold text-[12px]">Cancel</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* ─── QUIZ CODE CARD ─────────────────────────────────────────── */}
          <View
            className="bg-surface dark:bg-dark-surface rounded-2xl border border-border-warm dark:border-dark-border overflow-hidden"
            style={{ shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: isDark ? 0.3 : 0.08, shadowRadius: 6, elevation: 3 }}
          >
            <View className="p-4 flex-row">
              {/* Icon — neutral rounded square with 123 */}
              <View className="w-[48px] h-[48px] rounded-xl bg-[#F4F4F5] dark:bg-[#151D27] items-center justify-center mr-3">
                <Text className="text-[#FF5A1F] text-xl font-black">123</Text>
              </View>
              <View className="flex-1">
                <Text className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">Quiz Code</Text>
                <Text className="text-sm text-text-secondary dark:text-dark-text-secondary mt-0.5 leading-[16px]">
                  Join a specific battle using a quiz code from your friend! Perfect for private matches.
                </Text>
              </View>
            </View>

            {!quizCodeMode.visible ? (
              <TouchableOpacity onPress={showQuizCodeMode} disabled={isLoading} className="mx-4 mb-4"
                style={{ shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
              >
                <LinearGradient
                  colors={["#FF5A1F", "#FF6A00"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ borderRadius: 14, overflow: "hidden", height: 48, opacity: isLoading ? 0.7 : 1 }}
                >
                  <View className="flex-1 px-5 flex-row items-center justify-between">
                    <View className="flex-1" />
                    <Text className="text-white font-bold text-base">Enter Quiz Code</Text>
                    <View className="flex-1 items-end">
                      <View className="w-6 h-6 rounded-full bg-surface items-center justify-center">
                        <Ionicons name="arrow-forward" size={15} color="#FF7A00" />
                      </View>
                    </View>
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            ) : (
              <View className="mx-4 mb-4 gap-3">
                <TextInput
                  className="border border-border-warm dark:border-dark-border rounded-xl px-4 py-3 text-center text-[15px] font-bold text-text-primary dark:text-dark-text-primary bg-surface-alt dark:bg-dark-elevated"
                  placeholder="Enter Quiz Code"
                  placeholderTextColor={isDark ? "#858C96" : "#92929A"}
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
                <View className="flex-row gap-2">
                  <TouchableOpacity className="flex-1" onPress={handleJoinQuizCode} disabled={quizCodeMode.joining}
                    style={{ shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
                  >
                    <LinearGradient
                      colors={["#FF5A1F", "#FF6A00"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ borderRadius: 14, overflow: "hidden", height: 48, opacity: quizCodeMode.joining ? 0.7 : 1 }}
                    >
                      <View className="flex-1 flex-row justify-center items-center gap-2">
                        {quizCodeMode.joining && <ActivityIndicator size="small" color="white" />}
                        <Text className="text-white font-bold text-base">
                          {quizCodeMode.joining ? "Joining..." : "Join Battle"}
                        </Text>
                      </View>
                    </LinearGradient>
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="px-4 py-3 bg-surface-alt dark:bg-dark-elevated rounded-xl"
                    onPress={cancelMode}
                    disabled={quizCodeMode.joining}
                  >
                    <Text className="text-text-secondary dark:text-dark-text-secondary font-bold text-base">Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          {/* ─── CREATE ROOM CARD ───────────────────────────────────────── */}
          <View
            className="bg-surface dark:bg-dark-surface rounded-2xl border border-border-warm dark:border-dark-border overflow-hidden"
            style={{ shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: isDark ? 0.3 : 0.08, shadowRadius: 6, elevation: 3 }}
          >
            <View className="p-4 flex-row">
              {/* Icon — neutral rounded square with house */}
              <View className="w-[48px] h-[48px] rounded-xl bg-[#F4F4F5] dark:bg-[#151D27] items-center justify-center mr-3">
                <FontAwesome name="home" size={30}
                  color="#FF5A1F"/>
              </View>
              <View className="flex-1">
                <Text className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">Create Room</Text>
                <Text className="text-sm text-text-secondary dark:text-dark-text-secondary mt-0.5 leading-[16px]">
                  Create your own battle room and invite friends to join! Be the host and control the game.
                </Text>
              </View>
            </View>

            {!createRoomMode.visible ? (
              <TouchableOpacity onPress={showCreateRoomMode} disabled={isLoading} className="mx-4 mb-4"
                style={{ shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
              >
                <LinearGradient
                  colors={["#FF5A1F", "#FF6A00"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ borderRadius: 14, overflow: "hidden", height: 48, opacity: isLoading ? 0.7 : 1 }}
                >
                  <View className="flex-1 px-5 flex-row items-center justify-between">
                    <View className="flex-1" />
                    <Text className="text-white font-bold text-base">Create New Room</Text>
                    <View className="flex-1 items-end">
                      <View className="w-6 h-6 rounded-full bg-surface items-center justify-center">
                        <Ionicons name="arrow-forward" size={15} color="#FF7A00" />
                      </View>
                    </View>
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            ) : (
              <View className="mx-4 mb-4 gap-3">
                <TextInput
                  className="border border-border-warm dark:border-dark-border rounded-xl px-4 py-3 text-center text-[15px] text-text-primary dark:text-dark-text-primary bg-surface-alt dark:bg-dark-elevated"
                  placeholder="Enter Room Name (Optional)"
                  placeholderTextColor={isDark ? "#858C96" : "#92929A"}
                  value={createRoomMode.name}
                  onChangeText={(text) => setCreateRoomMode((prev) => ({ ...prev, name: text }))}
                  maxLength={20}
                  returnKeyType="done"
                  onSubmitEditing={handleCreateRoom}
                  blurOnSubmit={true}
                  editable={!createRoomMode.creating}
                />
                <View className="flex-row gap-2">
                  <TouchableOpacity className="flex-1" onPress={handleCreateRoom} disabled={createRoomMode.creating}
                    style={{ shadowColor: isDark ? "#FF6A00" : "#32153F", shadowOpacity: isDark ? 0.12 : 0.10, shadowRadius: isDark ? 5 : 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
                  >
                    <LinearGradient
                      colors={["#FF5A1F", "#FF7200"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ borderRadius: 14, overflow: "hidden", height: 48, opacity: createRoomMode.creating ? 0.7 : 1 }}
                    >
                      <View className="flex-1 flex-row justify-center items-center gap-2">
                        {createRoomMode.creating && <ActivityIndicator size="small" color="white" />}
                        <Text className="text-white font-bold text-base ">
                          {createRoomMode.creating ? "Creating..." : "Create Room"}
                        </Text>
                      </View>
                    </LinearGradient>
                  </TouchableOpacity>
                  <TouchableOpacity
                    className="px-4 py-3 bg-surface-alt dark:bg-dark-elevated rounded-xl"
                    onPress={cancelMode}
                    disabled={createRoomMode.creating}
                  >
                    <Text className="text-text-secondary dark:text-dark-text-secondary font-bold text-base">Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          {/* Motivational footer */}
          <View className="flex-row items-center justify-center py-3 px-4 bg-surface-warm dark:bg-dark-elevated rounded-2xl">
            <Image
              source={require("../../assets/icons/ribbon-badge.png")}
              style={{ width: 22, height: 22 }}
              tintColor={isDark ? "#FF6A00" : "#FF5A1F"}
            />
            <Text className="text-[12px] text-text-secondary dark:text-dark-text-secondary ml-2">
              Win battles, <Text className="text-primary font-bold">earn points</Text> and climb the leaderboard!
            </Text>
            <Text className="ml-1 text-[14px]">📈</Text>
          </View>

          {/* Banner Ad */}
          {showAds && (
            <View style={{ alignItems: "center", overflow: "hidden", width: "100%" }} className="pb-4">
              <BannerAd
                unitId={BANNER_AD_UNIT_ID!}
                size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
                requestOptions={{ requestNonPersonalizedAdsOnly: true }}
              />
            </View>
          )}

        </View>
      </ScrollView>
    </View>
  );
}
