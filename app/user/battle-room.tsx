import { useLocalSearchParams, useRouter } from "expo-router";
import { get, ref } from "firebase/database";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  ScrollView,
  Share,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { battleManager } from "../../utils/battleManager";
import useBattleStartListener from "../../utils/battlelistner";
import { useFocusEffect } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  incrementBattleCount
} from "../../utils/dailyLimitsUtils";

// ─── Subscription flag ────────────────────────────────────────────────────────
// Set to true for subscribers to skip ads. Wire up real logic later.
const IS_SUBSCRIBED = false;

function normalizeRoomId(roomId: any): string {
  if (!roomId) return "";
  if (Array.isArray(roomId)) return roomId[0];
  return String(roomId);
}

interface RoomPlayer {
  name: string;
  username?: string;
  avatar?: number;
  score?: number;
  userId?: string;
  isHost?: boolean;
  ready: boolean;
  connected: boolean;
}

interface Room {
  roomName?: string;
  code?: string;
  players: Record<string, RoomPlayer>;
  status: string;
  hostId?: string;
  matchmakingRoom?: boolean;
  questions?: any[];
  currentQuestion?: number;
  rematchAt: any;
  maxPlayers: any;
  rematchRoomId?: string;
}

export default function BattleRoom() {
  const router = useRouter();
  const { roomId, isHost, searching, isRandomRematch, computerCreated, forceComputer, rematchKey } = useLocalSearchParams();
  const isSearchingMode = searching === 'true'

  useEffect(() => {
    const checkBlockedRoom = async () => {
      const rid = normalizeRoomId(roomId);
      let blockedRooms: string[] = [];
      try {
        blockedRooms = JSON.parse(
          (await AsyncStorage.getItem("blockedRooms")) || "[]",
        );
      } catch (e) { }
      if (blockedRooms.includes(rid)) router.replace("/user/home");
    };
    checkBlockedRoom();
  }, [roomId]);

  useEffect(() => {
    if (!roomId && !isSearchingMode) {
      Alert.alert("Error", "Room not found.");
      router.replace("/user/home");
    }
  }, [roomId, isSearchingMode]);


  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<any>(null);
  const [matchmakingTimeout, setMatchmakingTimeout] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [battleStarting, setBattleStarting] = useState(false);
  const [opponentFound, setOpponentFound] = useState(false);
  const startTriggered = useRef(false);
  const [battleStartAttempted, setBattleStartAttempted] = useState(false);
  const navigationInProgress = useRef(false);
  const validateListenerRef = useRef<(() => void) | null>(null);

  const userId = auth.currentUser?.uid;
  const timeoutRef = useRef<any>(null);
  const battleStartTimeoutRef = useRef<any>(null);
  const cleanupRef = useRef(false);
  const computerOpponentTimeoutRef = useRef<any>(null);
  const computerTimerStarted = useRef(false);
  const matchmakingRoomRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const searchStartedAtRef = useRef<number>(0);

  // ─── Search progress for UI timer bar ─────────────────────────────────────
  const SEARCH_BUDGET_MS = 15000;
  const [searchProgress, setSearchProgress] = useState(0); // 0–1
  const searchProgressRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!isSearchingMode) return;
    setSearchProgress(0);
    const startTime = Date.now();
    searchProgressRef.current = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / SEARCH_BUDGET_MS, 1);
      setSearchProgress(progress);
      if (progress >= 1) {
        if (searchProgressRef.current) clearInterval(searchProgressRef.current);
      }
    }, 100);
    return () => {
      if (searchProgressRef.current) clearInterval(searchProgressRef.current);
    };
  }, [isSearchingMode, rematchKey]);

  const performCleanup = useCallback(async () => {
    if (cleanupRef.current) return;
    cleanupRef.current = true;
    try {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      if (battleStartTimeoutRef.current) {
        clearTimeout(battleStartTimeoutRef.current);
        battleStartTimeoutRef.current = null;
      }
      if (computerOpponentTimeoutRef.current) {
        clearTimeout(computerOpponentTimeoutRef.current);
        computerOpponentTimeoutRef.current = null;
      }
      if (roomId && !navigationInProgress.current) {
        await battleManager.updatePlayerConnection(roomId as string, false);
      }
      setBattleStarting(false);
      setBattleStartAttempted(false);
      setMatchmakingTimeout(false);
      setOpponentFound(false);
    } catch (err) {
      console.error("Cleanup error:", err);
    } finally {
      setTimeout(() => {
        cleanupRef.current = false;
      }, 1000);
    }
  }, [roomId]);

  // useBattleStartListener is only needed in searching mode where validateAndListen
  // isn't running yet. In room mode, validateAndListen is the single source of truth
  // for navigation to battle-screen — running both creates two identical onValue
  // subscriptions on rooms/{roomId} simultaneously.
  useBattleStartListener(isSearchingMode ? roomId as string : '', isHost === "true");

  useFocusEffect(
    useCallback(() => {
      setOpponentFound(false);
      startTriggered.current = false;
      computerTimerStarted.current = false;
      navigationInProgress.current = false;
    }, []),
  );

  useEffect(() => {
    if (!room?.players) return;
    const playerCount = Object.keys(room.players).length;
    if (playerCount === 2) {
      if (computerOpponentTimeoutRef.current) {
        clearTimeout(computerOpponentTimeoutRef.current);
        computerOpponentTimeoutRef.current = null;
      }
      setOpponentFound(true);
    }
  }, [room?.players]);

  useEffect(() => {
    if (!roomId || !room?.matchmakingRoom) return;
    if (room.status !== "waiting") return;
    if (computerTimerStarted.current) return;
    if (computerCreated === 'true') return;

    const playerCount = Object.keys(room.players || {}).length;
    const isHostUser = isHost === "true";

    if (playerCount == 1 && isHostUser) {
      computerTimerStarted.current = true;
      computerOpponentTimeoutRef.current = setTimeout(async () => {
        try {
          const result = await battleManager.createComputerOpponent(
            roomId as string,
          );
          if (result.success) setOpponentFound(true);
        } catch (err) {
          console.error("BattleRoom: Error creating computer opponent", err);
          setMatchmakingTimeout(true);
        }
      }, 12000);
    }

    return () => {
      if (room.status !== "waiting") {
        clearTimeout(computerOpponentTimeoutRef.current);
        computerOpponentTimeoutRef.current = null;
      }
    };
  }, [roomId, room?.matchmakingRoom, room?.status, isHost, computerCreated]);

  useEffect(() => {
    if (!room?.matchmakingRoom) return;
    const playerCount = Object.keys(room.players || {}).length;
    if (playerCount >= 2) {
      setMatchmakingTimeout(false);
      setOpponentFound(true);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      return;
    }
    if (playerCount === 1) {
      timeoutRef.current = setTimeout(async () => {
        if (isMounted && Object.keys(room.players || {}).length < 2)
          setMatchmakingTimeout(true);
      }, 15000);
    }
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [room?.matchmakingRoom, room?.players, isMounted, roomId]);

  useEffect(() => {
    if (computerCreated !== 'true') return;
    if (!room || !room.players) return;
    if (room.status !== 'waiting') return;
    if (startTriggered.current) return;
    if (Object.keys(room.players).length < 2) return;

    startTriggered.current = true;
    setBattleStarting(true);

    battleManager.startBattle(roomId as string).catch(err => {
      console.error('Auto-start failed', err);
      setBattleStarting(false);
      startTriggered.current = false;
    });
  }, [computerCreated, room?.status, room?.players, roomId]);

  useEffect(() => {
    setIsMounted(true);
    return () => {
      setIsMounted(false);
      performCleanup();
    };
  }, [performCleanup]);

  useEffect(() => {
    const connectToRoom = async () => {
      if (roomId && !isSearchingMode)
        await battleManager.updatePlayerConnection(roomId as string, true);
    };
    connectToRoom();
    return () => {
      if (roomId && !navigationInProgress.current && !isSearchingMode) {
        battleManager.updatePlayerConnection(roomId as string, false);
      }
    };
  }, [roomId]);

  useEffect(() => {
    // Skip validateAndListen in searching mode — useBattleStartListener is the
    // single listener in that flow. Running both creates two simultaneous onValue
    // subscriptions on the same room once a roomId is found during matchmaking.
    if (!roomId || !isMounted || isSearchingMode) return;

    const validateAndListen = async () => {
      try {
        const unsubscribe = battleManager.listenToRoom(
          roomId as string,
          async (roomData: any) => {
            if (!roomData) {
              Alert.alert("Room Expired", "This battle room no longer exists", [
                {
                  text: "OK",
                  onPress: () => router.replace("/user/multiplayer-mode-selection"),
                },
              ]);
              return;
            }
            setRoom(roomData);
            setLoading(false);

            if (roomData?.status === "waiting") {
              startTriggered.current = false;
              setBattleStarting(false);
              setBattleStartAttempted(false);
            }

            if (
              roomData?.rematchRoomId &&
              !navigationInProgress.current &&
              isHost !== "true"
            ) {
              navigationInProgress.current = true;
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

            // Navigation to battle-screen — single source of truth
            if (
              roomData?.status === "playing" &&
              !navigationInProgress.current
            ) {
              const rid = normalizeRoomId(roomId);
              let blockedRooms: string[] = [];
              try {
                blockedRooms = JSON.parse(
                  (await AsyncStorage.getItem("blockedRooms")) || "[]",
                );
              } catch (e) { }
              if (blockedRooms.includes(rid)) return;

              if (
                roomData.players &&
                (!roomData.players[userId!] ||
                  roomData.players[userId!].connected === false)
              )
                return;

              navigationInProgress.current = true;
              router.replace({
                pathname: "/user/battle-screen",
                params: {
                  roomId,
                  isHost,
                  ...(computerCreated === 'true' ? { battleMode: 'computer' } : {}),
                },
              });
            }
          },
        );

        return () => {
          if (unsubscribe) unsubscribe();
        };
      } catch (err: any) {
        if (err.message?.includes("permission")) {
          Alert.alert(
            "Permission Error",
            "You don't have permission to access this room",
          );
        } else {
          setError(err);
        }
      }
    };

    validateAndListen().then((cleanup) => {
      if (cleanup) validateListenerRef.current = cleanup;
    });

    return () => {
      if (validateListenerRef.current) {
        validateListenerRef.current();
        validateListenerRef.current = null;
      }
    };
  }, [roomId, isMounted, userId, isHost, isSearchingMode]);

  // ─── Random mode matchmaking effect — untouched ───────────────────────────
  useEffect(() => {
    if (!isSearchingMode) return;

    cancelledRef.current = false;
    cleanupRef.current = false;
    startTriggered.current = false;
    computerTimerStarted.current = false;
    navigationInProgress.current = false;
    matchmakingRoomRef.current = null;
    setOpponentFound(false);
    setBattleStarting(false);
    setError(null);
    setRoom(null);

    const user = auth.currentUser;
    if (!user?.uid) {
      Alert.alert('Error', 'Not signed in');
      router.replace('/user/multiplayer-mode-selection');
      return;
    }

    if (forceComputer === 'true') {
      cancelledRef.current = false;
      let cancelled = false;

      const runFakeSearch = async () => {
        try {
          battleManager.resetUserBattleState().catch(console.warn);

          const isRematch = isRandomRematch === 'true';
          const fakeDelay = isRematch
            ? 3000 + Math.floor(Math.random() * 3000)
            : 3000 + Math.floor(Math.random() * 2000);
          await new Promise<void>(resolve => {
            const t = setTimeout(resolve, fakeDelay);
            const check = setInterval(() => {
              if (cancelledRef.current) { clearTimeout(t); clearInterval(check); resolve(); }
            }, 100);
            setTimeout(() => clearInterval(check), fakeDelay + 200);
          });
          if (cancelledRef.current || cancelled) return;

          const roomName = `Battle-${user.displayName || 'Player'}`;
          const roomData = await battleManager.createRoom(roomName, 2, { forBot: true });
          const createdRoomId = roomData.roomId;
          if (cancelledRef.current || cancelled) { battleManager.leaveRoom(createdRoomId).catch(console.warn); return; }
          matchmakingRoomRef.current = createdRoomId;

          await battleManager.createComputerOpponent(createdRoomId);
          if (cancelledRef.current || cancelled) { battleManager.leaveRoom(createdRoomId).catch(console.warn); return; }

          await battleManager.startBattle(createdRoomId);
          if (cancelledRef.current || cancelled) return;

          incrementBattleCount(user.uid).catch(console.warn);

          router.replace({
            pathname: '/user/battle-screen',
            params: { roomId: createdRoomId, isHost: 'true', battleMode: 'computer' },
          });
        } catch (err: any) {
          if (cancelledRef.current || cancelled) return;
          console.error('forceComputer flow failed', err);
          Alert.alert('Error', err?.message || 'Failed to start battle.');
          router.replace('/user/multiplayer-mode-selection');
        }
      };

      runFakeSearch();

      return () => {
        cancelled = true;
        cancelledRef.current = true;
        if (matchmakingRoomRef.current) {
          battleManager.leaveRoom(matchmakingRoomRef.current).catch(console.warn);
          matchmakingRoomRef.current = null;
        }
        battleManager.resetUserBattleState().catch(console.warn);
      };
    }

    cancelledRef.current = false;
    searchStartedAtRef.current = Date.now();
    const GLOBAL_BUDGET_MS = 15000;
    let globalTimerId: ReturnType<typeof setTimeout> | null = null;
    let globalTimedOut = false;
    let globalPromiseResolve: (() => void) | null = null;
    const globalPromise = new Promise<void>((resolve) => {
      globalPromiseResolve = resolve;
      globalTimerId = setTimeout(() => { globalTimedOut = true; resolve(); }, GLOBAL_BUDGET_MS);
    });

    const runMatchmaking = async () => {
      try {
        battleManager.resetUserBattleState().catch(console.warn)
        if (cancelledRef.current) return

        let foundRoomId: string | undefined
        let foundIsHost: boolean | undefined
        let findMatchError: any = null

        const findMatchPromise = (async () => {
          try {
            const result = await Promise.race([
              battleManager.findRandomMatch(2),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('__find_timeout__')), 10000)
              ),
            ])
            foundRoomId = result.roomId
            foundIsHost = result.isHost
          } catch (err) {
            findMatchError = err
          }
        })()

        await Promise.race([findMatchPromise, globalPromise])

        if (globalTimedOut) {
          if (cancelledRef.current) return

          if (!foundRoomId) {
            const roomName = `Battle-${user.displayName || 'Player'}`
            const roomData = await battleManager.createRoom(roomName, 2, { forBot: true })
            foundRoomId = roomData.roomId
            foundIsHost = true
          } else if (!foundIsHost) {
            foundIsHost = true
          }

          if (foundIsHost) {
            try {
              await battleManager.createComputerOpponent(foundRoomId)
            } catch (e) {
              console.warn('Computer opponent creation failed:', e)
            }
          }

          router.replace({
            pathname: '/user/battle-room',
            params: {
              roomId: foundRoomId,
              isHost: foundIsHost ? 'true' : 'false',
              computerCreated: 'true',
            },
          })
          return
        }

        if (cancelledRef.current) {
          if (foundRoomId) battleManager.leaveRoom(foundRoomId).catch(console.warn)
          return
        }

        if (findMatchError) {
          if (findMatchError.message === '__find_timeout__') {
            if (cancelledRef.current) return

            if (!foundRoomId) {
              const roomName = `Battle-${user.displayName || 'Player'}`
              const roomData = await battleManager.createRoom(roomName, 2, { forBot: true })
              foundRoomId = roomData.roomId
              foundIsHost = true
            } else {
              foundIsHost = true
            }
            await battleManager.createComputerOpponent(foundRoomId)
            router.replace({
              pathname: '/user/battle-room',
              params: {
                roomId: foundRoomId,
                isHost: 'true',
                computerCreated: 'true',
              },
            })
            return
          }
          throw findMatchError
        }

        matchmakingRoomRef.current = foundRoomId
        incrementBattleCount(user.uid).catch(console.warn)

        if (!foundIsHost) {
          matchmakingRoomRef.current = null
          router.replace({
            pathname: '/user/battle-room',
            params: { roomId: foundRoomId, isHost: 'false' },
          })
          return
        }

        const elapsed = Date.now() - searchStartedAtRef.current
        const remainingMs = Math.max(2000, GLOBAL_BUDGET_MS - elapsed)

        let unsubscribeRoom: (() => void) | null = null
        let opponentTimerId: ReturnType<typeof setTimeout> | null = null

        await new Promise<void>((resolve) => {
          let done = false
          const finish = () => {
            if (!done) {
              done = true
              resolve()
            }
          }

          unsubscribeRoom = battleManager.listenToRoom(foundRoomId, (roomData: any) => {
            if (cancelledRef.current) {
              finish()
              return
            }
            const count = Object.keys(roomData?.players || {}).length
            if (count >= 2) finish()
          })

          opponentTimerId = setTimeout(async () => {
            if (done || cancelledRef.current) return
            try {
              await battleManager.createComputerOpponent(foundRoomId)
            } catch (e) {
              console.warn('Computer opponent error:', e)
            }
            if (!done && !cancelledRef.current) finish()
          }, remainingMs)
        })

        if (unsubscribeRoom) unsubscribeRoom()
        if (opponentTimerId) clearTimeout(opponentTimerId)

        if (cancelledRef.current) {
          battleManager.leaveRoom(foundRoomId).catch(console.warn)
          return
        }

        matchmakingRoomRef.current = null
        router.replace({
          pathname: '/user/battle-room',
          params: {
            roomId: foundRoomId,
            isHost: 'true',
            computerCreated: 'true',
          },
        })
      } catch (error: any) {
        if (cancelledRef.current) return
        console.error('Matchmaking failed:', error)
        Alert.alert('Matchmaking Failed', error?.message || 'Failed to find a match.')
        router.replace('/user/multiplayer-mode-selection')
      } finally {
        if (globalTimerId) {
          clearTimeout(globalTimerId)
          globalTimerId = null
        }
        if (globalPromiseResolve) {
          globalPromiseResolve()
        }
      }
    }

    runMatchmaking();

    return () => {
      cancelledRef.current = true;
      if (globalTimerId) { clearTimeout(globalTimerId); globalTimerId = null; }
      if (globalPromiseResolve) globalPromiseResolve();
    };
  }, [isSearchingMode, forceComputer, rematchKey]);

  // ─── Handlers ─────────────────────────────────────────────────────────────

  const handleStartBattle = async () => {
    if (battleStarting) return;
    startTriggered.current = false;
    try {
      setBattleStarting(true);
      setBattleStartAttempted(true);
      await battleManager.startBattle(roomId as string);
      setBattleStarting(false);
      setBattleStartAttempted(false);
    } catch (err) {
      console.error("Start battle error:", err);
      setBattleStarting(false);
      setBattleStartAttempted(false);
      Alert.alert("Failed to start battle", (err as any)?.message ?? String(err));
    }
  };

  const handleLeaveRoom = async () => {
    try {
      await performCleanup();
      await battleManager.leaveRoom(roomId as string);
      router.replace("/user/multiplayer-mode-selection");
    } catch (err) {
      console.error("Leave room error:", err);
      Alert.alert("Error", "Failed to leave room.");
      router.replace("/user/multiplayer-mode-selection");
    }
  };

  const handleShareRoomCode = () => {
    if (!room?.code) return;
    Share.share({
      message: `🎮 Join my TezMaths Battle Room!\n\n🔑 Room Code: ${room.code}\n\nOpen the app and enter the code to join. Let's battle! 🚀`,
    }).catch(console.warn);
  };

  const handleStartRematch = async () => {
    if (battleStarting) return;
    startTriggered.current = false;
    setBattleStarting(true);
    try {
      const { newRoomId } = await battleManager.createRematchRoom(roomId as string);
      router.replace({
        pathname: "/user/battle-room",
        params: { roomId: newRoomId, isHost: "true" },
      });
    } catch (err: any) {
      console.error("Rematch error:", err);
      setBattleStarting(false);
      startTriggered.current = false;
      navigationInProgress.current = false;
      Alert.alert("Rematch Failed", (err as any)?.message ?? "Failed to start rematch.");
    }
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  if (error) {
    return (
      <View className="flex-1 justify-center items-center bg-white dark:bg-dark-bg">
        <Text className="text-red-500 text-xl">{error.message}</Text>
        <TouchableOpacity
          onPress={() => router.replace("/user/multiplayer-mode-selection")}
        >
          <Text className="text-blue-500 mt-4">Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loading || isSearchingMode) return (
    <View className="flex-1 justify-center items-center p-4 bg-white dark:bg-dark-bg">
      <ActivityIndicator size="large" color="#9333ea" />
      <Text className="text-2xl mt-4 font-bold text-primary">
        {isSearchingMode ? "Finding Opponent..." : "Starting Battle..."}
      </Text>
      {isSearchingMode && (
        <Text className="text-gray-500 dark:text-gray-400 mt-2">Searching for the best match</Text>
      )}
      {isSearchingMode && (
        <TouchableOpacity
          className="mt-6 bg-gray-200 dark:bg-dark-surface px-4 py-2 rounded-lg"
          onPress={() => {
            cancelledRef.current = true;
            if (searchProgressRef.current) clearInterval(searchProgressRef.current);
            if (matchmakingRoomRef.current) {
              battleManager.leaveRoom(matchmakingRoomRef.current).catch(console.warn);
              matchmakingRoomRef.current = null;
            }
            battleManager.resetUserBattleState().catch(console.warn);
            router.replace('/user/multiplayer-mode-selection');
          }}
        >
          <Text className="text-gray-700 dark:text-gray-200 font-bold">Cancel Search</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  if (!room) {
    return (
      <View className="flex-1 justify-center items-center bg-white dark:bg-dark-bg">
        <Text className="text-gray-900 dark:text-gray-50">Room not found</Text>
        <TouchableOpacity onPress={() => router.replace('/user/multiplayer-mode-selection')}>
          <Text className="text-blue-500 mt-4">Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Finished state (room mode only) ──────────────────────────────────────
  if (room.status === "finished" && !room.matchmakingRoom) {
    // Random/computer mode: results screen handles rematch, just show spinner
    if (forceComputer === 'true') {
      return (
        <View className="flex-1 justify-center items-center p-4 bg-white dark:bg-dark-bg">
          <ActivityIndicator size="large" color="#9333ea" />
          <Text className="text-xl mt-4 font-bold text-center text-black dark:text-gray-50">Finding next opponent...</Text>
          <Text className="text-gray-500 dark:text-gray-400 mt-2 text-center">Get ready!</Text>
        </View>
      );
    }

    // Show spinner while host is creating the rematch room
    if (battleStarting) {
      return (
        <View className="flex-1 justify-center items-center p-4 bg-white dark:bg-dark-bg">
          <ActivityIndicator size="large" color="#9333ea" />
          <Text className="text-xl mt-4 font-bold text-center text-black dark:text-gray-50">Starting Rematch...</Text>
          <Text className="text-gray-500 dark:text-gray-400 mt-2 text-center">Get ready!</Text>
        </View>
      );
    }

    return (
      <ScrollView className="flex-1 bg-white dark:bg-dark-bg p-4">
        <Text className="text-2xl font-bold text-center my-4 text-black dark:text-gray-50">{room.roomName}</Text>
        <Text className="text-center text-gray-500 dark:text-gray-400 mb-4">Battle Complete!</Text>

        <View className="mb-6">
          <Text className="text-xl font-semibold mb-2 text-black dark:text-gray-50">Players</Text>
          {Object.entries(room.players || {}).map(([id, player]) => (
            <View key={id} className="flex-row items-center py-2 border-b border-gray-200 dark:border-dark-border">
              <Text className="flex-1 text-lg text-black dark:text-gray-50">
                {(player as RoomPlayer).name}{" "}
                {(player as RoomPlayer).isHost ? "(Host)" : ""}
                {id === userId ? " (You)" : ""}
              </Text>
              <Text className={`font-semibold text-sm ${(player as RoomPlayer).connected === false ? "text-red-500" : "text-green-600"}`}>
                {(player as RoomPlayer).connected === false ? "Disconnected" : "Connected"}
              </Text>
            </View>
          ))}
        </View>

        {isHost === "true" ? (
          // Host always enabled — createRematchRoom handles reconnection internally
          <TouchableOpacity
            className="py-4 rounded-xl mb-4 bg-purple-600"
            onPress={handleStartRematch}
          >
            <Text className="text-white font-bold text-center text-lg">
              🔄 Start Rematch
            </Text>
          </TouchableOpacity>
        ) : (
          <View className="py-4 rounded-xl mb-4 bg-gray-100 dark:bg-dark-surface items-center">
            <ActivityIndicator size="small" color="#9333ea" style={{ marginBottom: 6 }} />
            <Text className="text-gray-600 dark:text-gray-300 text-center font-medium">
              Waiting for host to start the rematch...
            </Text>
          </View>
        )}

        <TouchableOpacity
          className="bg-red-500 px-6 py-3 rounded-lg self-center"
          onPress={handleLeaveRoom}
        >
          <Text className="text-white font-bold">Leave Room</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  if (
    room.rematchAt &&
    !room.matchmakingRoom &&
    !battleStarting &&
    isHost !== 'true' &&
    room.status === 'waiting' &&
    (Date.now() - room.rematchAt < 30000)
  ) {
    return (
      <View className="flex-1 justify-center items-center p-4 bg-white dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#9333ea" />
        <Text className="text-xl mt-4 font-bold text-center text-black dark:text-gray-50">Waiting for host to start...</Text>
        <Text className="text-gray-500 dark:text-gray-400 mt-2 text-center">Get ready!</Text>
      </View>
    );
  }

  if (room.matchmakingRoom) {
    if (matchmakingTimeout) {
      return (
        <View className="flex-1 justify-center items-center p-4 bg-white dark:bg-dark-bg">
          <Text className="text-2xl text-center mb-4 text-black dark:text-gray-50">⏱️ Matchmaking Timed Out</Text>
          <Text className="text-gray-600 dark:text-gray-300 text-center mb-6">
            We couldn't find an opponent. Please try again.
          </Text>
          <TouchableOpacity
            className="bg-red-500 px-6 py-3 rounded-lg"
            onPress={() => { performCleanup(); router.replace("/user/multiplayer-mode-selection"); }}
          >
            <Text className="text-white font-bold">Try Again</Text>
          </TouchableOpacity>
        </View>
      );
    }

    const playerCount = Object.keys(room.players || {}).length;
    return (
      <View className="flex-1 justify-center items-center p-4 bg-white dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#9333ea" />
        <Text className="text-2xl mt-4 font-bold text-black dark:text-gray-50">
          {playerCount >= 2 ? "⚡ Battle Starting..." : "🔍 Finding Opponent..."}
        </Text>
        {playerCount < 2 && (
          <>
            <Text className="text-gray-500 dark:text-gray-400 mt-2">Searching for the best match</Text>
            <TouchableOpacity
              className="mt-6 bg-gray-200 dark:bg-dark-surface px-4 py-2 rounded-lg"
              onPress={() => { performCleanup(); router.replace("/user/multiplayer-mode-selection"); }}
            >
              <Text className="text-gray-700 dark:text-gray-200 font-bold">Cancel Search</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    );
  }

  const connectedCount = Object.values(room.players || {}).filter((p: any) => p.connected !== false).length;

  return (
    <ScrollView className="flex-1 bg-white dark:bg-dark-bg p-4">
      <Text className="text-2xl font-bold text-center my-4 text-black dark:text-gray-50">{room.roomName}</Text>

      {/* Room code row — with Share button for host */}
      <View className="flex-row items-center justify-center mb-6 gap-3">
        <Text className="text-center text-lg text-black dark:text-gray-50">Room Code: {room.code}</Text>
        {isHost === "true" && (
          <TouchableOpacity
            onPress={handleShareRoomCode}
            className="bg-gray-200 dark:bg-dark-surface px-3 py-1 rounded-lg"
          >
            <Text className="text-sm font-bold text-black dark:text-gray-50">📤 Share</Text>
          </TouchableOpacity>
        )}
      </View>

      <View className="mb-6">
        <Text className="text-xl font-semibold mb-2 text-black dark:text-gray-50">
          Players {connectedCount}/{room.maxPlayers ?? Object.keys(room.players).length}
        </Text>
        {Object.entries(room.players).map(([id, player]) => (
          <View key={id} className="flex-row items-center py-2 border-b border-gray-200 dark:border-dark-border">
            <Text className="flex-1 text-lg text-black dark:text-gray-50">
              {(player as RoomPlayer).name}{" "}
              {(player as RoomPlayer).isHost && "(Host)"}
              {id === userId && " (You)"}
            </Text>
            <Text className={`font-semibold text-sm ${(player as RoomPlayer).connected !== false ? "text-green-600" : "text-red-500"}`}>
              {(player as RoomPlayer).connected !== false ? "● Connected" : "○ Disconnected"}
            </Text>
          </View>
        ))}
      </View>

      {computerCreated === 'true' ? (
        <View className="flex-1 justify-center items-center p-4">
          <ActivityIndicator size="large" color="#9333ea" />
          <Text className="text-xl mt-4 font-bold text-center text-black dark:text-gray-50">Starting Battle...</Text>
          <Text className="text-gray-500 dark:text-gray-400 mt-2 text-center">Get ready!</Text>
        </View>
      ) : battleStarting ? (
        <View className="flex-1 justify-center items-center p-4">
          <ActivityIndicator size="large" color="#9333ea" />
          <Text className="text-xl mt-4 font-bold text-center text-black dark:text-gray-50">Starting Rematch...</Text>
          <Text className="text-gray-500 dark:text-gray-400 mt-2 text-center">Get ready!</Text>
        </View>
      ) : isHost === 'true' ? (
        <TouchableOpacity
          className={`py-4 rounded-xl mb-4 ${connectedCount >= 2 ? 'bg-green-500' : 'bg-gray-400'}`}
          onPress={handleStartBattle}
          disabled={connectedCount < 2}
        >
          <Text className="text-white font-bold text-center text-lg">
            Start Battle
          </Text>
        </TouchableOpacity>
      ) : (
        <View className="py-4 rounded-xl mb-4 bg-gray-100 dark:bg-dark-surface items-center">
          <Text className="text-gray-600 dark:text-gray-300 text-center font-medium">
            Waiting for host to start the battle...
          </Text>
          <Text className="text-gray-400 dark:text-gray-500 text-center text-sm mt-1">
            {connectedCount}/2 players connected
          </Text>
        </View>
      )}

      <TouchableOpacity
        className="bg-red-500 px-6 py-3 rounded-lg self-center"
        onPress={handleLeaveRoom}
      >
        <Text className="text-white font-bold">Leave Room</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
