import {
    equalTo, get, increment, limitToFirst, off, onDisconnect, onValue, orderByChild, push, query,
    ref, remove, serverTimestamp, set, update
} from "firebase/database";
import { auth, database } from "../firebase/firebaseConfig";

// DEV: Auto-dump Firebase stats every 60s.
// SAFETY: __DEV__ is unreliable in Expo EAS builds — it can be true in builds
// distributed to real users via "development client". We guard with two extra
// runtime checks that are always false in production bundles:
//   1. process.env.NODE_ENV !== 'production'  — set by Metro/Babel for release builds
//   2. process.env.EXPO_PUBLIC_ENV !== 'production' — set in .env.production
// Both must be non-production for the interval to start.
let _devStatsInterval = null;
const _isDevEnvironment = (
    typeof __DEV__ !== 'undefined' && __DEV__ === true &&
    process.env.NODE_ENV !== 'production' &&
    process.env.EXPO_PUBLIC_ENV !== 'production'
);
if (_isDevEnvironment) {
    _devStatsInterval = setInterval(() => {
        try {
            const { fbDumpStats } = require('./firebaseLogger');
            fbDumpStats();
        } catch (_e) { /* firebaseLogger may not exist in all builds */ }
    }, 60000);
}

// Call this to stop the dev stats poller (e.g., on logout, or in test teardown)
export const clearDevStatsInterval = () => {
    if (_devStatsInterval !== null) {
        clearInterval(_devStatsInterval);
        _devStatsInterval = null;
    }
};

// ==================== FIREBASE REFERENCES ====================

export const getRoomRef = (roomId) => ref(database, `rooms/${roomId}`);
export const getUserRef = (userId) => ref(database, `users/${userId}`);
export const getUserStatsRef = (userId) => ref(database, `users/${userId}/stats`);
export const getUserProfileRef = (userId) => ref(database, `users/${userId}/profile`);
export const getUserProfileFieldRef = (userId, field) => ref(database, `users/${userId}/profile/${field}`);
export const getUserProgressRef = (userId) => ref(database, `users/${userId}/progress`);
export const getUserMetaRef = (userId) => ref(database, `users/${userId}/meta`);
export const getPlayerRef = (roomId, userId) => ref(database, `rooms/${roomId}/players/${userId}`);
export const getPresenceRef = (userId) => ref(database, `presence/${userId}`);
export const getRoomsRef = () => ref(database, "rooms");
export const getUserRoomsRef = (userId, roomId = null) => ref(database, `userRooms/${userId}${roomId ? `/${roomId}` : ''}`);
export const getRoomQuestionsRef = (roomId) => ref(database, `roomQuestions/${roomId}`);
export const getUserContactsRef = (userId) => ref(database, `users/${userId}/contacts`);
export const getLeaderboardEntryRef = (userId) => ref(database, `leaderboard/${userId}`);

// ==================== AUTHENTICATION ====================

export const waitForAuth = () => {
    return new Promise((resolve, reject) => {
        if (auth.currentUser?.uid) {
            resolve(auth.currentUser);
            return;
        }

        const unsubscribe = auth.onAuthStateChanged((user) => {
            unsubscribe();
            if (user?.uid) {
                resolve(user);
            } else {
                reject(new Error("User not authenticated"));
            }
        });

        setTimeout(() => {
            unsubscribe();
            reject(new Error("Authentication timeout"));
        }, 10000);
    });
};

export const getCurrentUserId = async () => {
    try {
        const user = await waitForAuth();
        return user.uid;
    } catch (error) {
        throw error;
    }
};

export const getCurrentUser = () => auth.currentUser;

import { trackRead } from './bandwidthTracker';

// ==================== SAFE FIREBASE OPERATIONS ====================

export const safeGet = async (dbRef, screen = "Unknown") => {
    try {
        const snapshot = await get(dbRef);
        // DEV: Log Firebase read
        if (__DEV__) {
            const { fbLog } = require('./firebaseLogger');
            fbLog(screen, dbRef.toString(), snapshot.val());
        }
        // PRODUCTION: Track bandwidth
        trackRead(screen, dbRef.toString(), snapshot.val());
        return {
            snapshot,
            data: snapshot.val(),
            exists: snapshot.exists(),
            success: true,
            error: null
        };
    } catch (error) {
        console.error("Firebase get error:", error);
        return {
            snapshot: null,
            data: null,
            exists: false,
            success: false,
            error
        };
    }
};

export const safeSet = async (dbRef, data, includeTimestamp = true) => {
    try {
        const dataToSet = includeTimestamp
            ? { ...data, lastActivity: serverTimestamp() }
            : data;
        await set(dbRef, dataToSet);
        return { success: true, error: null };
    } catch (error) {
        console.error("Firebase set error:", error);
        return { success: false, error };
    }
};

export const safeUpdate = async (dbRef, data, includeTimestamp = true) => {
    try {
        const dataToUpdate = includeTimestamp
            ? { ...data, lastActivity: serverTimestamp() }
            : data;
        await update(dbRef, dataToUpdate);
        return { success: true, error: null };
    } catch (error) {
        console.error("Firebase update error:", error);
        return { success: false, error };
    }
};

export const safeRemove = async (dbRef) => {
    try {
        await remove(dbRef);
        return { success: true, error: null };
    } catch (error) {
        // Suppress PERMISSION_DENIED errors — these are expected for non-host players
        if (error?.message?.includes('PERMISSION_DENIED')) {
            console.warn("[safeRemove] Permission denied (expected for non-host):", dbRef?.toString?.() || '');
            return { success: false, error };
        }
        console.error("Firebase remove error:", error);
        return { success: false, error };
    }
};

export const safePush = async (dbRef, data, includeTimestamp = true) => {
    try {
        const dataToSet = includeTimestamp
            ? { ...data, createdAt: serverTimestamp(), lastActivity: serverTimestamp() }
            : data;
        const newRef = push(dbRef);
        await set(newRef, dataToSet);
        return { success: true, ref: newRef, key: newRef.key, error: null };
    } catch (error) {
        console.error("Firebase push error:", error);
        return { success: false, ref: null, key: null, error };
    }
};

// ==================== USER OPERATIONS ====================

export const getUserData = async (userId) => {
    // L1: In-memory cache from UserListenerService (0 Firebase reads)
    try {
        const { default: UserListenerService } = await import('./UserListenerService');
        const cached = UserListenerService.getInstance().getLastData();
        if (cached && Object.keys(cached).length > 0 && cached.username) {
            return cached;
        }
    } catch (_) {}

    // L2: Clean up legacy contacts under profile node before fetching to avoid downloading them
    try {
        const { remove } = await import("firebase/database");
        await remove(ref(database, `users/${userId}/profile/contacts`)).catch(() => {});
    } catch (_) {}

    // Read from split subnodes and merge into flat object.
    // practiceProgress and completedQuizzes intentionally excluded — both grow unbounded
    // and are not needed in the hot-path cache that gets re-fetched on every refresh().
    const [profileResult, statsResult, completedLevelsResult, lastCompletionResult] = await Promise.all([
        safeGet(getUserProfileRef(userId), "getUserData"),
        safeGet(getUserStatsRef(userId), "getUserData"),
        safeGet(ref(database, `users/${userId}/progress/completedLevels`), "getUserData"),
        safeGet(ref(database, `users/${userId}/progress/lastCompletionDate`), "getUserData"),
    ]);

    const profileData = profileResult.success ? { ...(profileResult.data || {}) } : {};
    delete profileData.contacts;
    delete profileData.practiceProgress;

    return {
        ...profileData,
        ...(statsResult.success ? (statsResult.data || {}) : {}),
        ...(completedLevelsResult.success && completedLevelsResult.data !== null ? { completedLevels: completedLevelsResult.data } : {}),
        // completedQuizzes excluded — grows unbounded, not needed in hot path
        ...(lastCompletionResult.success && lastCompletionResult.data !== null ? { lastCompletionDate: lastCompletionResult.data } : {}),
    };
};

// Field categorization for user data routing
const USER_STATS_FIELDS = new Set([
    "totalPoints", "highScore", "highScoreTime", "streak", "currentLevel",
    "highestCompletedLevelCompleted", "referrals", "referralsSent", "xp",
    "lastPlayedDate", "lastPlayedLevel",
]);
const USER_PROGRESS_FIELDS = new Set([
    "completedLevels", "completedQuizzes", "lastCompletionDate", "practiceProgress",
]);
const USER_META_FIELDS = new Set(["isnewuser", "lastActivity"]);

export const updateUserData = async (userId, updates) => {
    // Route each field to the correct subnode
    const statsUpdates = {};
    const profileUpdates = {};
    const progressUpdates = {};
    const metaUpdates = {};

    for (const [key, value] of Object.entries(updates)) {
        if (key === "lastActivity") {
            metaUpdates[key] = value;
        } else if (USER_STATS_FIELDS.has(key)) {
            statsUpdates[key] = value;
        } else if (USER_PROGRESS_FIELDS.has(key)) {
            progressUpdates[key] = value;
        } else if (USER_META_FIELDS.has(key)) {
            metaUpdates[key] = value;
        } else {
            profileUpdates[key] = value;
        }
    }

    // Always write lastActivity to meta
    metaUpdates.lastActivity = serverTimestamp();

    const promises = [];
    if (Object.keys(statsUpdates).length > 0) {
        promises.push(safeUpdate(getUserStatsRef(userId), statsUpdates, false));
    }
    if (Object.keys(profileUpdates).length > 0) {
        promises.push(safeUpdate(getUserProfileRef(userId), profileUpdates, false));
    }
    if (Object.keys(progressUpdates).length > 0) {
        promises.push(safeUpdate(getUserProgressRef(userId), progressUpdates, false));
    }
    promises.push(safeUpdate(getUserMetaRef(userId), metaUpdates, false));

    const results = await Promise.all(promises);
    return results.every(r => r.success) ? { success: true, error: null } : results.find(r => !r.success);
};

export const updateUserScore = async (userId, scoreToAdd) => {
    try {
        if (scoreToAdd <= 0) return { success: false };

        // Use server-side increment — no read needed, atomic operation
        return await safeUpdate(getUserStatsRef(userId), {
            totalPoints: increment(scoreToAdd)
        }, false);
    } catch (error) {
        console.error("Update user score error:", error);
        return { success: false, error };
    }
};

// ==================== PRESENCE OPERATIONS ====================

export const setupUserPresence = async (userId) => {
    try {
        const presenceRef = getPresenceRef(userId);
        await set(presenceRef, {
            online: true,
            lastSeen: serverTimestamp()
        });
        onDisconnect(presenceRef).remove();
        return { success: true, presenceRef };
    } catch (error) {
        console.warn("Setup presence error:", error);
        return { success: false, error };
    }
};

export const removeUserPresence = async (userId) => {
    return await safeRemove(getPresenceRef(userId));
};

// ==================== ROOM OPERATIONS ====================

export const createRoom = async (roomData) => {
    const result = await safePush(getRoomsRef(), roomData);
    return result;
};

export const getRoomData = async (roomId) => {
    return await safeGet(getRoomRef(roomId));
};

export const updateRoom = async (roomId, updates) => {
    return await safeUpdate(getRoomRef(roomId), updates);
};

export const deleteRoom = async (roomId) => {
    return await safeRemove(getRoomRef(roomId));
};

export const getRoomsByStatus = async (status) => {
    // OPTIMIZED: Limit to 20 rooms max to avoid downloading all waiting rooms at scale
    return await safeGet(query(
        getRoomsRef(),
        orderByChild("status"),
        equalTo(status),
        limitToFirst(20)
    ));
};

export const getRoomByCode = async (roomCode) => {
    return await safeGet(query(
        getRoomsRef(),
        orderByChild("code"),
        equalTo(roomCode.toUpperCase())
    ));
};

// ==================== PLAYER OPERATIONS ====================

export const addPlayerToRoom = async (roomId, userId, playerData) => {
    return await safeUpdate(getPlayerRef(roomId, userId), {
        ...playerData,
        joinedAt: serverTimestamp()
    });
};

export const updatePlayer = async (roomId, userId, updates) => {
    return await safeUpdate(getPlayerRef(roomId, userId), updates);
};

export const removePlayer = async (roomId, userId) => {
    return await safeRemove(getPlayerRef(roomId, userId));
};

export const updatePlayerConnection = async (roomId, userId, connected) => {
    return await safeUpdate(getPlayerRef(roomId, userId), {
        connected,
        lastSeen: serverTimestamp()
    });
};

// ==================== QUESTION OPERATIONS ====================

// getQuizzes() REMOVED — was downloading the entire /quizzes node (9MB).
// Use QuizCacheService.getQuizzesByLevel(level) for per-level queries.

// ==================== ROOM QUESTIONS OPERATIONS ====================

export const setRoomQuestions = async (roomId, questions) => {
    return await safeSet(getRoomQuestionsRef(roomId), questions, false);
};

export const getRoomQuestions = async (roomId) => {
    return await safeGet(getRoomQuestionsRef(roomId));
};

// ==================== LISTENER OPERATIONS ====================

export const listenToRoom = (roomId, callback) => {
    if (!roomId) {
        console.warn("listenToRoom: No roomId provided");
        return () => { };
    }

    const roomRef = getRoomRef(roomId);
    const handler = (snapshot) => {
        const roomData = snapshot.val();
        // DEV: Log Firebase listener data
        if (__DEV__) {
            const { fbLog } = require('./firebaseLogger');
            fbLog("RoomListener", `rooms/${roomId}`, roomData);
        }
        // PRODUCTION: Track bandwidth
        trackRead("RoomListener", `rooms/${roomId}`, roomData);
        callback(roomData);
    };

    onValue(roomRef, handler);

    return () => {
        off(roomRef, "value", handler);
    };
};

export const removeListener = (dbRef, handler) => {
    try {
        off(dbRef, "value", handler);
        return { success: true };
    } catch (error) {
        console.warn("Error removing listener:", error);
        return { success: false, error };
    }
};

// ==================== BATCH OPERATIONS ====================

export const batchUpdateRoom = async (roomId, updates) => {
    return await safeUpdate(getRoomRef(roomId), updates);
};

export const removeUserFromAllRooms = async (userId) => {
    try {
        await safeRemove(getUserRoomsRef(userId));
        return { success: true };
    } catch (error) {
        console.error("Remove user from all rooms error:", error);
        return { success: false, error };
    }
};

export const cleanupRoomComplete = async (roomId, playerIds = []) => {
    try {
        const cleanupPromises = [
            deleteRoom(roomId),
            safeRemove(getMatchmakingRef(roomId)),
            safeRemove(getRoomQuestionsRef(roomId))
        ];

        playerIds.forEach(playerId => {
            cleanupPromises.push(
                safeRemove(getUserRoomsRef(playerId, roomId))
            );
        });

        await Promise.allSettled(cleanupPromises);
        return { success: true };
    } catch (error) {
        console.error("Cleanup room error:", error);
        return { success: false, error };
    }
};

// ==================== UTILITY OPERATIONS ====================

export const generateUniqueRoomCode = async () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const maxAttempts = 10;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        let code = '';
        for (let i = 0; i < 5; i++) {
            code += chars.charAt(Math.floor(Math.random() * chars.length));
        }

        const { exists } = await getRoomByCode(code);
        if (!exists) {
            return code;
        }
    }

    throw new Error("Failed to generate unique room code");
};

// ==================== LEADERBOARD OPERATIONS ====================

export const updateLeaderboardEntry = async (userId, data) => {
    try {
        await update(ref(database, `leaderboard/${userId}`), data);
        return { success: true };
    } catch (error) {
        console.warn("Leaderboard entry update failed:", error.message);
        return { success: false };
    }
};

export const serverTime = () => serverTimestamp();
export { increment };
