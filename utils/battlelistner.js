import { useEffect, useRef } from 'react';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { battleManager } from './battleManager';
import { getCurrentUser } from './firebaseService';

// ─── Subscription flag ────────────────────────────────────────────────────────
// Set to true for subscribers to skip ads. Wire up real logic later.
const IS_SUBSCRIBED = false;

const useBattleStartListener = (roomId, isHost) => {
    const router = useRouter();
    const listenerRef = useRef(null);
    const navigationAttempted = useRef(false);
    const isDestroyed = useRef(false);

    useEffect(() => {
        if (!roomId) return;

        const cleanup = () => {
            if (listenerRef.current) {
                listenerRef.current();
                listenerRef.current = null;
            }
            navigationAttempted.current = false;
            isDestroyed.current = true;
        };

        const handleRoomUpdate = async (roomData) => {
            // CRITICAL: Check if component is destroyed first
            if (isDestroyed.current) {
                return;
            }

            if (!roomData) return;

            // CRITICAL: Check blocked status FIRST before any navigation
            const roomIdStr = Array.isArray(roomId) ? roomId[0] : String(roomId);
            let blockedRooms = [];
            try {
                blockedRooms = JSON.parse(await AsyncStorage.getItem("blockedRooms") || "[]");
            } catch (e) {
                console.warn("Failed to check blocked rooms:", e);
            }

            if (blockedRooms.includes(roomIdStr)) {
                cleanup();
                return;
            }

            // Only evict when actively playing — during "waiting" (rematch setup)
            // non-host players legitimately start with connected:false.
            if (roomData.players && roomData.status === "playing") {
                const user = getCurrentUser();
                const userId = user?.uid;

                if (userId && (!roomData.players[userId] || roomData.players[userId].connected === false)) {
                    cleanup();
                    return;
                }
            }

            // Navigate to battle screen as soon as status is "playing".
            // Questions are written atomically with status in the same updateRoom call,
            // so they will always be present. battle-room.tsx's listener is the primary
            // navigation trigger; this is the fallback for cases where that listener fires first.
            // Reset navigation gate when room resets for rematch
            if (roomData.status === "waiting" || roomData.status === "finished") {
                navigationAttempted.current = false;
            }

            if (roomData.status === "playing" &&
                !navigationAttempted.current &&
                !isDestroyed.current) {

                navigationAttempted.current = true;

                router.replace({
                    pathname: "/user/battle-screen",
                    params: {
                        roomId: roomId,
                        isHost: isHost ? "true" : "false",
                    },
                });
            }

            // Handle battle end
            if (roomData.status === "finished") {
                cleanup();
            }
        };

        // Set up room listener
        listenerRef.current = battleManager.listenToRoom(roomId, handleRoomUpdate);

        return cleanup;
    }, [roomId, isHost, router]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            isDestroyed.current = true;
            if (listenerRef.current) {
                listenerRef.current();
                listenerRef.current = null;
            }
        };
    }, []);
};

export default useBattleStartListener;
