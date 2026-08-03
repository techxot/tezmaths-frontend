import AsyncStorage from "@react-native-async-storage/async-storage";
import ComputerOpponent from "./computerOpponent";
import * as FB from "./firebaseService";
import { getQuizzesForLevels } from "./QuizCacheService";
import { updateUserStreak } from "./streakManager";

// ─── Subscription flag ────────────────────────────────────────────────────────
// Set to true for subscribers to skip ads. Wire up real logic later.
const IS_SUBSCRIBED = false;

// ─── Blocked rooms memory cache ───────────────────────────────────────────────
// AsyncStorage reads inside listener callbacks (fired 50+ times per battle) are
// expensive. Cache the set in memory — only hit AsyncStorage on write.
let _blockedRoomsCache = null; // null = not loaded yet

async function getBlockedRooms() {
    if (_blockedRoomsCache !== null) return _blockedRoomsCache;
    try {
        const raw = await AsyncStorage.getItem("blockedRooms");
        _blockedRoomsCache = new Set(raw ? JSON.parse(raw) : []);
    } catch {
        _blockedRoomsCache = new Set();
    }
    return _blockedRoomsCache;
}

async function addBlockedRoom(roomId) {
    const set = await getBlockedRooms();
    if (set.has(roomId)) return;
    set.add(roomId);
    try {
        await AsyncStorage.setItem("blockedRooms", JSON.stringify([...set]));
    } catch { /* non-critical */ }
}

function isRoomBlocked(roomId) {
    if (_blockedRoomsCache === null) return false; // not loaded yet — non-blocking check
    return _blockedRoomsCache.has(String(roomId));
}

function invalidateBlockedRoomsCache() {
    _blockedRoomsCache = null;
}
// ─────────────────────────────────────────────────────────────────────────────

// ==================== CONSTANTS ====================
const FIXED_POINT_PER_QUESTION = 4;
const FIXED_NUMBER_OF_QUESTIONS = 25;
const HOST_TIMEOUT_MS = 45_000;
const QUESTION_TIME_LIMIT = 15;
const CACHE_DURATION = 5 * 60 * 1000;

// ==================== UTILITY FUNCTIONS ====================

const shuffleArray = (array) => {
    const a = [...array];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
};

const createPlayerData = (userData, isHost = false, ready = false) => {
    const username =
        userData.username || userData.name || (isHost ? "Host" : "Player");
    return {
        name: username,
        username: username,
        avatar: userData.avatar || 0,
        userId: userData.userId,
        ready,
        connected: true,
        isHost,
        score: 0,
    };
};

const createBattlePlayerUpdates = (players) => {
    const playerUpdates = {};
    for (const playerId in players) {
        const prefix = `players/${playerId}`;
        Object.assign(playerUpdates, {
            [`${prefix}/score`]: 0,
            [`${prefix}/answers`]: {},
            [`${prefix}/answer`]: "",
            [`${prefix}/winner`]: false,
            [`${prefix}/consecutiveCorrect`]: 0,
            [`${prefix}/ready`]: false,
            [`${prefix}/finalScore`]: 0,
            [`${prefix}/isWinner`]: false,
        });
    }
    return playerUpdates;
};

const createPlayerResetUpdates = (players) => {
    const playerUpdates = {};
    Object.keys(players).forEach((playerId) => {
        playerUpdates[`players/${playerId}/answer`] = "";
        playerUpdates[`players/${playerId}/winner`] = false;
        playerUpdates[`players/${playerId}/answers`] = {};   // clear old answer mappings
        playerUpdates[`players/${playerId}/consecutiveCorrect`] = 0;
    });
    return playerUpdates;
};

const createBattleInitData = (questionData, now) => {
    return {
        status: "playing",
        questions: questionData.questions,
        currentQuestion: 0,
        currentLevel: 1,
        totalQuestions: FIXED_NUMBER_OF_QUESTIONS,
        questionTimeLimit: QUESTION_TIME_LIMIT,
        gameStartedAt: FB.serverTime(),
        questionStartedAt: FB.serverTime(),
        questionTransition: false,
        nextQuestionStartTime: null,
        currentWinner: null,
        gameEndReason: null,
        gameWinner: null,
        finishedAt: null,
    };
};

const calculatePlayerScores = (players) => {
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

const createFinalPlayerUpdates = (playerArray) => {
    const playerUpdates = {};
    playerArray.forEach((player, index) => {
        playerUpdates[`players/${player.userId}/finalScore`] = player.score;
        playerUpdates[`players/${player.userId}/isWinner`] = index === 0;
        playerUpdates[`players/${player.userId}/placement`] = index + 1;
    });
    return playerUpdates;
};

const generateFallbackQuestions = (count = FIXED_NUMBER_OF_QUESTIONS) => {
    const operations = [
        { op: "+", range: [1, 50] },
        { op: "-", range: [1, 30] },
        { op: "*", range: [1, 12] },
        { op: "÷", range: [1, 10] },
    ];

    const questions = [];
    const usedCombinations = new Set();

    for (let i = 0; i < count; i++) {
        let answer, questionText, signature;
        let attempts = 0;

        do {
            const operation =
                operations[Math.floor(Math.random() * operations.length)];
            let num1, num2;

            switch (operation.op) {
                case "+":
                    num1 =
                        Math.floor(Math.random() * operation.range[1]) + operation.range[0];
                    num2 =
                        Math.floor(Math.random() * operation.range[1]) + operation.range[0];
                    answer = num1 + num2;
                    questionText = `${num1} + ${num2}`;
                    signature = `add_${num1}_${num2}`;
                    break;
                case "-":
                    num1 =
                        Math.floor(Math.random() * operation.range[1]) +
                        operation.range[0] +
                        10;
                    num2 =
                        Math.floor(Math.random() * Math.min(num1, operation.range[1])) +
                        operation.range[0];
                    answer = num1 - num2;
                    questionText = `${num1} - ${num2}`;
                    signature = `sub_${num1}_${num2}`;
                    break;
                case "*":
                    num1 =
                        Math.floor(Math.random() * operation.range[1]) + operation.range[0];
                    num2 =
                        Math.floor(Math.random() * operation.range[1]) + operation.range[0];
                    answer = num1 * num2;
                    questionText = `${num1} × ${num2}`;
                    signature = `mul_${num1}_${num2}`;
                    break;
                case "÷":
                    num2 =
                        Math.floor(Math.random() * operation.range[1]) + operation.range[0];
                    answer =
                        Math.floor(Math.random() * operation.range[1]) + operation.range[0];
                    num1 = num2 * answer;
                    questionText = `${num1} ÷ ${num2}`;
                    signature = `div_${num1}_${num2}`;
                    break;
            }
            attempts++;
        } while (usedCombinations.has(signature) && attempts < 10);

        usedCombinations.add(signature);

        questions.push({
            question: questionText,
            correctAnswer: answer.toString(),
            timeLimit: QUESTION_TIME_LIMIT,
            points: FIXED_POINT_PER_QUESTION,
            explanation: `Calculate ${questionText}`,
            level: Math.floor(i / 5) + 1,
            signature,
        });
    }

    return questions;
};

const processQuizData = (quizzesData, startLevel, maxLevels) => {
    const questionsByLevel = {};
    const levelSettings = {};

    Object.values(quizzesData).forEach((quiz) => {
        const level = quiz.level || 1;
        if (level >= startLevel && level <= maxLevels) {
            levelSettings[level] = {
                pointsPerQuestion: FIXED_POINT_PER_QUESTION,
            };

            if (quiz.questions) {
                const questions = Array.isArray(quiz.questions)
                    ? quiz.questions
                    : Object.values(quiz.questions);
                questions.forEach((q) => {
                    if (q.questionText && q.correctAnswer !== undefined) {
                        if (!questionsByLevel[level]) questionsByLevel[level] = [];
                        questionsByLevel[level].push({
                            question: q.questionText,
                            correctAnswer: q.correctAnswer.toString(),
                            timeLimit: QUESTION_TIME_LIMIT,
                            points: FIXED_POINT_PER_QUESTION,
                            explanation: q.explanation || "",
                            level: level,
                        });
                    }
                });
            }
        }
    });

    return { questionsByLevel, levelSettings };
};

const collectQuestionsFromLevels = (questionsByLevel, availableLevels) => {
    const battleQuestions = [];
    const TARGET_TOTAL = FIXED_NUMBER_OF_QUESTIONS;
    let questionsCollected = 0;

    const getQuestionsFromLevel = (level, count) => {
        if (!questionsByLevel[level]?.length) return [];
        return shuffleArray([...questionsByLevel[level]]).slice(0, Math.min(count, questionsByLevel[level].length));
    };

    for (
        let level = 1;
        level <= 5 && questionsCollected < TARGET_TOTAL;
        level++
    ) {
        if (availableLevels.includes(level)) {
            const questions = getQuestionsFromLevel(level, 3);
            battleQuestions.push(...questions);
            questionsCollected += questions.length;
        }
    }

    for (
        let level = 6;
        level <= 10 && questionsCollected < TARGET_TOTAL;
        level++
    ) {
        if (availableLevels.includes(level)) {
            const questions = getQuestionsFromLevel(level, 2);
            battleQuestions.push(...questions);
            questionsCollected += questions.length;
        }
    }

    if (questionsCollected < TARGET_TOTAL) {
        const remainingNeeded = TARGET_TOTAL - questionsCollected;
        const allRemainingQuestions = [];

        availableLevels.forEach((level) => {
            if (questionsByLevel[level]) {
                const usedQuestions = battleQuestions.filter(
                    (q) => q.level === level,
                ).length;
                const remainingFromLevel = questionsByLevel[level].slice(usedQuestions);
                allRemainingQuestions.push(...remainingFromLevel);
            }
        });

        const shuffled = shuffleArray(allRemainingQuestions);
        battleQuestions.push(...shuffled.slice(0, remainingNeeded));
    }

    return battleQuestions;
};

const validateRoomForJoining = (roomData, userId) => {
    if (roomData.status === "finished") {
        throw new Error("Room has ended");
    }
    if (roomData.status === "playing") {
        throw new Error("Game already in progress");
    }
    const currentPlayers = Object.keys(roomData.players || {});
    const maxPlayers = roomData.maxPlayers || 4;
    if (currentPlayers.length >= maxPlayers && !currentPlayers.includes(userId)) {
        throw new Error("Room is full");
    }
};

const validateBattleStart = (room, userId) => {
    if (!room) throw new Error("Room not found");
    if (room.hostId !== userId) {
        console.warn("Only host can start battle");
        return false;
    }
    if (room.status === "playing") {
        console.warn("Battle already started");
        return false;
    }
    if (room.status === "finished") {
        // Room reset hasn't propagated yet — caller should retry.
        throw new Error("Room not ready for battle yet. Please try again.");
    }
    const connectedPlayers = Object.values(room.players || {}).filter(
        (p) => p.connected,
    );
    if (connectedPlayers.length < 2) {
        throw new Error("At least 2 connected players are required");
    }
    return true;
};

const findAvailableMatchmakingRoom = (roomsData, userId, maxPlayers) => {
    if (!roomsData) return null;
    const now = Date.now();
    const HOST_TIMEOUT_MS = 60000; // 60 seconds

    const available = Object.entries(roomsData)
        .filter(([, room]) => {
            // Must be a matchmaking room with correct player count
            if (!room.matchmakingRoom) return false;
            if (room.roomName !== "Random Battle") return false;
            if (Object.keys(room.players || {}).length >= maxPlayers) return false;
            // Host must be connected
            if (room.players?.[room.hostId]?.connected !== true) return false;

            const roomAge = now - (room.lastActivity || room.createdAt || 0);
            if (roomAge > HOST_TIMEOUT_MS) return false;
            // Don't join own room
            if (room.hostId === userId) return false;
            return true;
        })
        .sort(([, a], [, b]) => (a.createdAt || 0) - (b.createdAt || 0)) // oldest first
        .map(([roomId, roomData]) => ({ roomId, roomData }))[0];

    return available || null;
};

// ==================== BATTLE MANAGER CLASS ====================

export class BattleManager {
    constructor() {
        this.userId = null;
        this.listeners = new Map();
        this.activeRooms = new Set();
        this.userPresenceRef = null;
        this.isInitialized = false;
        this.initializationPromise = null;

        // Question caching
        this.questionCache = new Map();
        this.usedQuestionSignatures = new Set();
        this.lastCacheTime = 0;

        // Computer opponent tracking
        this.computerOpponent = null;
        this.isComputerBattle = false;
        this.computerScheduledQuestions = new Map();

        // Question timeout tracking
        this.questionTimeouts = new Map();

        // Track question start times for precise computer timing
        this.questionStartTimes = new Map(); // roomId -> timestamp
    }


    // ==================== INITIALIZATION ====================

    async ensureInitialized() {
        if (this.isInitialized) return;

        if (this.initializationPromise) {
            return this.initializationPromise;
        }

        this.initializationPromise = (async () => {
            try {
                await this.setupUserPresence();
                this.preGenerateQuestions().catch(() => { });
                this.isInitialized = true;
            } catch (error) {
                console.warn("BattleManager initialization deferred");
                this.isInitialized = false;
            } finally {
                this.initializationPromise = null;
            }
        })();

        return this.initializationPromise;
    }

    async setupUserPresence() {
        try {
            const user = await FB.waitForAuth();
            this.userId = user.uid;

            const { presenceRef } = await FB.setupUserPresence(this.userId);
            this.userPresenceRef = presenceRef;
        } catch (error) {
            console.warn("User presence setup skipped:", error.message);
            throw error;
        }
    }

    // ==================== QUESTION GENERATION ====================

    async generateQuestions(
        startLevel = 1,
        maxLevels = 10,
        forceRefresh = false,
    ) {
        const now = Date.now();
        const cacheKey = `${startLevel}_${maxLevels}`;

        // Prune stale cache entries on every generation attempt
        this.pruneQuestionCache();

        const shouldRefresh =
            forceRefresh ||
            now - this.lastCacheTime > CACHE_DURATION ||
            !this.questionCache.has(cacheKey);

        if (!shouldRefresh && this.questionCache.has(cacheKey)) {
            const cached = this.questionCache.get(cacheKey);
            if (forceRefresh) {
                this.usedQuestionSignatures.clear();
            }

            const selected = shuffleArray(cached.questions).slice(0, FIXED_NUMBER_OF_QUESTIONS);
            return { questions: selected, levelInfo: cached.levelInfo, totalLevels: cached.totalLevels };
        }

        try {
            // Build the array of levels to fetch
            const levels = [];
            for (let l = startLevel; l <= maxLevels; l++) {
                levels.push(l);
            }

            // Use QuizCacheService for level-based queries with caching
            const quizzesByLevel = await getQuizzesForLevels(levels);

            // Convert Map to flat object for processQuizData compatibility
            let hasData = false;
            const quizzesData = {};
            let idx = 0;
            for (const [level, quizzes] of quizzesByLevel.entries()) {
                if (quizzes && quizzes.length > 0) {
                    hasData = true;
                    for (const quiz of quizzes) {
                        quizzesData[idx] = quiz;
                        idx++;
                    }
                }
            }

            if (!hasData) {
                const fallbackQuestions = generateFallbackQuestions(
                    FIXED_NUMBER_OF_QUESTIONS,
                );
                const result = {
                    questions: fallbackQuestions,
                    levelInfo: [],
                    totalLevels: 0,
                };
                this.questionCache.set(cacheKey, result);
                this.lastCacheTime = now;
                return result;
            }

            const { questionsByLevel } = processQuizData(
                quizzesData,
                startLevel,
                maxLevels,
            );
            const availableLevels = Object.keys(questionsByLevel)
                .map(Number)
                .sort((a, b) => a - b);

            if (availableLevels.length === 0) {
                const fallbackQuestions = generateFallbackQuestions(
                    FIXED_NUMBER_OF_QUESTIONS,
                );
                const result = {
                    questions: fallbackQuestions,
                    levelInfo: [],
                    totalLevels: 0,
                };
                this.questionCache.set(cacheKey, result);
                this.lastCacheTime = now;
                return result;
            }

            const battleQuestions = collectQuestionsFromLevels(
                questionsByLevel,
                availableLevels,
            );
            let finalQuestions = battleQuestions.slice(0, FIXED_NUMBER_OF_QUESTIONS);

            if (finalQuestions.length < FIXED_NUMBER_OF_QUESTIONS) {
                const fallbackNeeded =
                    FIXED_NUMBER_OF_QUESTIONS - finalQuestions.length;
                const fallbackQuestions = generateFallbackQuestions(fallbackNeeded);
                finalQuestions = finalQuestions.concat(fallbackQuestions);
            }

            finalQuestions = finalQuestions.slice(0, FIXED_NUMBER_OF_QUESTIONS);

            const result = {
                questions: finalQuestions,
                levelInfo: availableLevels.map((level) => ({
                    level: level,
                    questionCount: questionsByLevel[level]?.length || 0,
                    pointsPerQuestion: FIXED_POINT_PER_QUESTION,
                    usedInBattle: finalQuestions.filter((q) => q.level === level).length,
                })),
                totalLevels: availableLevels.length,
            };

            this.questionCache.set(cacheKey, result);
            this.lastCacheTime = now;

            return result;
        } catch (error) {
            console.warn(
                "Question generation failed, using fallback:",
                error.message,
            );
            const fallbackQuestions = generateFallbackQuestions(
                FIXED_NUMBER_OF_QUESTIONS,
            );
            const result = {
                questions: fallbackQuestions,
                levelInfo: [],
                totalLevels: 0,
            };
            this.questionCache.set(cacheKey, result);
            this.lastCacheTime = now;
            return result;
        }
    }

    async preGenerateQuestions() {
        try {
            const questions = await this.generateQuestions(1, 10);
            AsyncStorage.setItem(
                "preGeneratedQuestions",
                JSON.stringify(questions),
            ).catch(() => { });
            return questions;
        } catch (error) {
            return {
                questions: generateFallbackQuestions(FIXED_NUMBER_OF_QUESTIONS),
            };
        }
    }

    // ==================== ROOM OPERATIONS ====================

    async validateRoomExists(roomId) {
        try {
            if (!roomId) {
                return { exists: false, error: "No room ID provided" };
            }

            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || !roomData) {
                return { exists: false, error: "Room not found" };
            }

            if (roomData.status === "finished") {
                return { exists: false, error: "Room has ended" };
            }

            return { exists: true, roomData, error: null };
        } catch (error) {
            return {
                exists: false,
                error: error.message || "Failed to validate room",
            };
        }
    }

    async createRoom(roomName, maxPlayers = 4) {
        try {
            await this.ensureInitialized();

            const userId = await FB.getCurrentUserId();
            const userData = await FB.getUserData(userId);
            const roomCode = await FB.generateUniqueRoomCode();

            const roomData = {
                roomName: roomName || "Battle Room",
                code: roomCode,
                hostId: userId,
                status: "waiting",
                maxPlayers: maxPlayers,
                originalPlayerCount: maxPlayers,
                players: {
                    [userId]: {
                        ...createPlayerData({ ...userData, userId }, true),
                        ready: false,
                    },
                },
            };

            const { success, key: roomId, error } = await FB.createRoom(roomData);

            if (!success) {
                throw error;
            }

            return { roomId, roomCode, roomData };
        } catch (error) {
            console.error("[createRoom] Error:", error);
            throw error;
        }
    }

    async joinRoom(roomCode) {
        try {
            await this.ensureInitialized();

            const userId = await FB.getCurrentUserId();

            if (!roomCode || roomCode.length < 4) {
                throw new Error("Invalid room code");
            }

            const { data: roomsData, exists } = await FB.getRoomByCode(roomCode);

            if (!exists) {
                throw new Error("Room not found or expired");
            }

            let roomId, roomData;
            Object.entries(roomsData).forEach(([id, data]) => {
                roomId = id;
                roomData = data;
            });

            validateRoomForJoining(roomData, userId);

            const userData = await FB.getUserData(userId);
            const playerData = createPlayerData({ ...userData, userId });

            await FB.addPlayerToRoom(roomId, userId, playerData);

            return { roomId, roomData };
        } catch (error) {
            console.error("[joinRoom] Error:", error);
            throw error;
        }
    }

    async findRandomMatch(maxPlayers = 2) {
        try {
            await this.ensureInitialized();
            const userId = await FB.getCurrentUserId();

            // Helper to search for an available room
            const searchForRoom = async () => {
                const { data: roomsData, exists } = await FB.getRoomsByStatus("waiting");
                return findAvailableMatchmakingRoom(exists ? roomsData : null, userId, maxPlayers);
            };

            // FIRST ATTEMPT — look for an existing room
            // Fetch userData and search in parallel — saves ~300ms on every path
            const [foundRoom, userData] = await Promise.all([
                searchForRoom(),
                FB.getUserData(userId),
            ]);

            if (foundRoom) {
                // JOIN existing room
                const playerData = createPlayerData({ ...userData, userId }, false, true);
                playerData.ready = true;
                await FB.addPlayerToRoom(foundRoom.roomId, userId, playerData);
                return { roomId: foundRoom.roomId, isHost: false };
            }

            // No room found — CREATE one
            const now = Date.now();
            const roomData = {
                roomName: "Random Battle",
                hostId: userId,
                status: "waiting",
                maxPlayers: maxPlayers,
                originalPlayerCount: maxPlayers,
                matchmakingRoom: true,
                createdAt: now,
                lastActivity: now,
                players: {
                    [userId]: {
                        ...createPlayerData({ ...userData, userId }, true),
                        ready: true,
                    },
                },
            };

            const { success, key: roomId, error } = await FB.createRoom(roomData);
            if (!success) throw error;

            // 100ms is enough for a competing create to land in Firebase
            await new Promise((resolve) => setTimeout(resolve, 100));
            const competingRoom = await searchForRoom();

            if (competingRoom) {
                // Deterministic tie-break: only the player whose roomId is
                // HIGHER yields. The LOWER roomId always hosts.
                // This prevents both players simultaneously deleting each
                // other's room and ending up in ghost rooms with no opponent.
                if (competingRoom.roomId < roomId) {
                    // Their room is lower — we yield, join them, delete ours
                    const playerData2 = createPlayerData({ ...userData, userId }, false, true);
                    playerData2.ready = true;
                    await FB.addPlayerToRoom(competingRoom.roomId, userId, playerData2);
                    await FB.deleteRoom(roomId).catch(() => { });
                    return { roomId: competingRoom.roomId, isHost: false };
                }
                // Our roomId is lower — stay as host, they will join us.
                // Fall through to wait as host below.
            }

            // We are alone (or we won the tie-break) — wait as host
            return { roomId, isHost: true };
        } catch (error) {
            console.error("findRandomMatch Error:", error);
            throw error;
        }
    }

    async leaveRoom(roomId) {
        try {
            const userId = await FB.getCurrentUserId();

            if (!roomId) {
                console.warn("[leaveRoom] No roomId provided");
                return;
            }

            this.removeRoomListener(roomId);

            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists) {
                return;
            }

            if (roomData.status === "playing") {
                return await this.leaveDuringBattle(roomId);
            }

            if (roomData.players?.[userId]) {
                await FB.removePlayer(roomId, userId);
            }

            const remainingPlayers = Object.keys(roomData.players || {}).filter(
                (id) => id !== userId,
            );
            if (remainingPlayers.length === 0 && userId === roomData.hostId) {
                await this.cleanupRoom(roomId, "no_players_left");
            }
        } catch (error) {
            console.error("[leaveRoom] Error:", error);
            this.removeRoomListener(roomId);
        }
    }

    async leaveDuringBattle(roomId) {
        try {
            const userId = await FB.getCurrentUserId();

            this.removeRoomListener(roomId);
            this.listeners.forEach((listener, listenerRoomId) => {
                if (listenerRoomId === roomId) {
                    FB.removeListener(FB.getRoomRef(roomId), listener.handler);
                    this.listeners.delete(listenerRoomId);
                }
            });

            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || !roomData) {
                return [];
            }

            const isHost = roomData.hostId === userId;
            const connectedPlayers = Object.values(roomData.players || {}).filter(
                (p) => p.connected !== false,
            );
            const playerCount = connectedPlayers.length;

            if (!isHost && (playerCount === 3 || playerCount === 4)) {
                let rid = String(roomId);
                await addBlockedRoom(rid);

                await FB.removePlayer(roomId, userId);
                await FB.safeRemove(FB.getUserRoomsRef(userId));
                await FB.removeUserPresence(userId);

                await AsyncStorage.multiRemove([
                    "currentBattleId",
                    "battleState",
                    "battleResults",
                    "lastBattleScore",
                    "battleProgress",
                    `battleState_${roomId}`,
                    `roomData_${roomId}`,
                    `playerData_${userId}`,
                    "lastRoomId",
                    "lastBattleData",
                ]);

                await this.resetUserBattleState();
                this.activeRooms.clear();

                return [];
            }

            if (roomData.players?.[userId]) {
                await FB.updatePlayer(roomId, userId, { connected: false });
            }

            const remainingPlayers = Object.values(roomData.players || {}).filter(
                (player) => player.userId !== userId && player.connected !== false,
            );

            if (remainingPlayers.length < 2 || isHost) {
                const playerArray = calculatePlayerScores(roomData.players);
                const endReason = isHost ? "host_left" : "insufficient_players";

                if (isHost) {
                    await FB.updateRoom(roomId, {
                        status: "finished",
                        results: playerArray,
                        gameEndReason: endReason,
                        finishedAt: FB.serverTime(),
                    });
                }

                return playerArray;
            }

            await FB.removePlayer(roomId, userId);
            return [];
        } catch (error) {
            console.error("[leaveDuringBattle] Error:", error);

            try {
                this.removeRoomListener(roomId);
                await this.resetUserBattleState();

                let rid = String(roomId);
                await addBlockedRoom(rid);
            } catch (cleanupError) {
                console.error("Cleanup on error failed:", cleanupError);
            }

            return [];
        }
    }

    async resetRoomForRematch(roomId) {
        try {
            const userId = await FB.getCurrentUserId();
            if (!roomId) throw new Error("No room ID provided");

            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || !roomData) throw new Error("Room not found");

            if (!roomData.players || Object.keys(roomData.players).length < 2) {
                throw new Error("At least 2 players are required for rematch");
            }

            const amHost = roomData.hostId === userId;
            if (!amHost) throw new Error("Only host can reset rematch room");

            const playerIds = Object.keys(roomData.players);

            const playerResetUpdates = {};
            playerIds.forEach((playerId) => {
                playerResetUpdates[`players/${playerId}/score`] = 0;
                playerResetUpdates[`players/${playerId}/answer`] = "";
                playerResetUpdates[`players/${playerId}/answers`] = {};
                playerResetUpdates[`players/${playerId}/winner`] = false;
                playerResetUpdates[`players/${playerId}/finalScore`] = 0;
                playerResetUpdates[`players/${playerId}/isWinner`] = false;
                playerResetUpdates[`players/${playerId}/placement`] = null;
                playerResetUpdates[`players/${playerId}/consecutiveCorrect`] = 0;
                playerResetUpdates[`players/${playerId}/battleStarted`] = false;
                playerResetUpdates[`players/${playerId}/ready`] = false;
                playerResetUpdates[`players/${playerId}/connected`] = true;
            });

            this.clearQuestionTimeout(roomId);
            this.computerScheduledQuestions.delete(roomId);
            this.questionStartTimes.delete(roomId);
            if (this.computerOpponent) {
                this.computerOpponent.clearAnsweredQuestions(roomId);
            }

            await FB.updateRoom(roomId, {
                ...playerResetUpdates,
                status: "waiting",
                questions: null,
                currentQuestion: null,
                currentLevel: 1,
                totalQuestions: null,
                questionTimeLimit: null,
                gameStartedAt: null,
                questionStartedAt: null,
                questionTransition: false,
                nextQuestionStartTime: null,
                currentWinner: null,
                gameEndReason: null,
                gameWinner: null,
                finishedAt: null,
                results: null,
                lastActivity: Date.now(),
                rematchAt: Date.now(),
            });

            return { success: true };
        } catch (error) {
            console.error("resetRoomForRematch Error:", error);
            throw error;
        }
    }

    async startRematch(roomId) {
        try {
            const userId = await FB.getCurrentUserId();
            if (!roomId) throw new Error("No room ID provided");

            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || !roomData) throw new Error("Room not found");

            // Allow rematch from either "finished" or "waiting" state
            // (waiting happens if resetRoomForRematch was called before startRematch)
            if (roomData.status === "playing") {
                throw new Error("Battle is already in progress");
            }

            const playerCount = Object.keys(roomData.players || {}).length;
            if (playerCount < 2) throw new Error("At least 2 players are required for rematch");
            if (roomData.hostId !== userId) throw new Error("Only host can start rematch");

            // Re-mark all players as connected before the check.
            // performCleanup() on battle-room unmount sets connected=false for all players;
            // by the time host presses Start Rematch both players have navigated back,
            // but Firebase may still reflect the old disconnected state.
            const playerIds = Object.keys(roomData.players || {});
            if (playerIds.length < 2) throw new Error("At least 2 players are required for rematch");

            // Reconnect all players in Firebase before proceeding
            // Reconnect all players — don't re-check connected count after,
            // Firebase propagation lag makes this unreliable. We already verified
            // playerCount >= 2 above using the player map keys (not connected flag).
            const reconnectUpdates = {};
            playerIds.forEach(pid => {
                reconnectUpdates[`players/${pid}/connected`] = true;
            });
            await FB.updateRoom(roomId, reconnectUpdates);
            // Small delay to let Firebase propagate before writing playing status
            await new Promise(resolve => setTimeout(resolve, 150));

            // ─── Clean up any previous computer opponent state (safe even if not used) ───
            this.clearQuestionTimeout(roomId);
            this.computerScheduledQuestions.delete(roomId);
            this.questionStartTimes.delete(roomId);
            if (this.computerOpponent) this.computerOpponent.clearAnsweredQuestions(roomId);
            this.usedQuestionSignatures.clear();

            // ─── Generate fresh questions ───
            let questionData;
            try {
                questionData = await this.generateQuestions(1, 10, false);
            } catch (e) {
                questionData = { questions: generateFallbackQuestions(FIXED_NUMBER_OF_QUESTIONS) };
            }
            if (!questionData.questions || questionData.questions.length < FIXED_NUMBER_OF_QUESTIONS) {
                const needed = FIXED_NUMBER_OF_QUESTIONS - (questionData.questions?.length || 0);
                questionData.questions = [...(questionData.questions || []), ...generateFallbackQuestions(needed)];
            }
            questionData.questions = questionData.questions.slice(0, FIXED_NUMBER_OF_QUESTIONS);

            const now = Date.now();

            // ─── Reset all players and start battle in one atomic update ───
            const playerResets = {};
            playerIds.forEach(pid => {
                playerResets[`players/${pid}/score`] = 0;
                playerResets[`players/${pid}/answer`] = "";
                playerResets[`players/${pid}/answers`] = {};
                playerResets[`players/${pid}/winner`] = false;
                playerResets[`players/${pid}/finalScore`] = 0;
                playerResets[`players/${pid}/isWinner`] = false;
                playerResets[`players/${pid}/placement`] = null;
                playerResets[`players/${pid}/consecutiveCorrect`] = 0;
                playerResets[`players/${pid}/battleStarted`] = true;
                playerResets[`players/${pid}/ready`] = false;
                playerResets[`players/${pid}/connected`] = true;
                playerResets[`players/${pid}/onResultsScreen`] = false;
                playerResets[`players/${pid}/inBattle`] = true;
            });

            // Write questions to separate node (keeps room listener lightweight)
            await FB.setRoomQuestions(roomId, questionData.questions);

            await FB.updateRoom(roomId, {
                ...playerResets,
                status: "playing",
                currentQuestion: 0,
                currentLevel: 1,
                totalQuestions: FIXED_NUMBER_OF_QUESTIONS,
                questionTimeLimit: QUESTION_TIME_LIMIT,
                gameStartedAt: FB.serverTime(), 
                questionStartedAt: FB.serverTime(), 
                questionTransition: false,
                nextQuestionStartTime: null,
                currentWinner: null,
                gameEndReason: null,
                gameWinner: null,
                finishedAt: null,
                results: null,
                originalPlayerCount: playerIds.length,
                rematchAt: FB.serverTime(),
                lastActivity: FB.serverTime(),
            });

            // ─── Start first question timer ───
            this.startQuestion(roomId, 0, questionData.questions[0]);

            return { success: true };
        } catch (error) {
            console.error("[startRematch] Error:", error);
            throw error;
        }
    }

    async createRematchRoom(oldRoomId) {
        try {
            const userId = await FB.getCurrentUserId();
            if (!userId) throw new Error("Not authenticated");

            // Fetch old room to get player list and room name
            const { data: oldRoom, exists } = await FB.getRoomData(oldRoomId);
            if (!exists || !oldRoom) throw new Error("Original room not found");

            const userData = await FB.getUserData(userId);
            const roomCode = await FB.generateUniqueRoomCode();

            // Build players map — explicitly fetch user data to NEVER lose usernames!
            // Fix "Unknown Player" ghost bug: Collect all players even if they left early
            const playerEntries = new Map();

            // 1. Add players from results (captures guests who already left for the results screen)
            if (oldRoom.results && Array.isArray(oldRoom.results)) {
                oldRoom.results.forEach(p => {
                    if (!p.userId.startsWith("computer_")) {
                        playerEntries.set(p.userId, { name: p.username, avatar: p.avatar });
                    }
                });
            }

            // 2. Add players currently active in old room
            Object.entries(oldRoom.players || {}).forEach(([pid, pdata]) => {
                if (!pid.startsWith("computer_")) {
                    playerEntries.set(pid, pdata);
                }
            });

            // 3. Guarantee Host is present
            if (!playerEntries.has(userId)) {
                playerEntries.set(userId, {});
            }

            const realPlayers = {};
            for (const [pid, pdata] of playerEntries.entries()) {
                let uData = {};
                try {
                    // Optimize: Use already fetched userData for host
                    uData = pid === userId ? userData : await FB.getUserData(pid);
                } catch (e) { }

                const finalName = uData?.username || uData?.name || pdata?.username || pdata?.name || (pid === userId ? "Host" : "Player");
                const finalAvatar = uData?.avatar !== undefined ? uData.avatar : (pdata?.avatar || 0);

                realPlayers[pid] = {
                    name: finalName,
                    username: finalName,
                    avatar: typeof finalAvatar === "number" ? finalAvatar : Number(finalAvatar) || 0,
                    userId: pid,
                    score: 0,
                    answer: "",
                    answers: {},
                    winner: false,
                    finalScore: 0,
                    isWinner: false,
                    placement: null,
                    consecutiveCorrect: 0,
                    battleStarted: false,
                    ready: false,
                    connected: pid === userId, // Only host is connected initially to prevent early battle start
                    onResultsScreen: false,
                    inBattle: false,
                    isHost: pid === userId,
                };
            }

            const newRoomData = {
                roomName: oldRoom.roomName || "Battle Room",
                code: roomCode,
                hostId: userId,
                status: "waiting",
                maxPlayers: oldRoom.maxPlayers || 2,
                originalPlayerCount: Object.keys(realPlayers).length,
                players: realPlayers,
                isRematchRoom: true,
                previousRoomId: oldRoomId,
                createdAt: Date.now(),
                lastActivity: Date.now(),
            };

            const { success, key: newRoomId, error } = await FB.createRoom(newRoomData);
            if (!success) throw error;
            // Write rematchRoomId BEFORE host navigates away, so all guests still listening get it
            await FB.updateRoom(oldRoomId, { rematchRoomId: newRoomId });
            return { newRoomId, roomCode };
        } catch (error) {
            console.error("[createRematchRoom] Error:", error);
            throw error;
        }
    }

    // ==================== BATTLE OPERATIONS ====================

    async startBattle(roomId) {
        try {
            const userId = await FB.getCurrentUserId();
            this.userId = userId;

            if (!roomId) throw new Error("No roomId provided");

            let { data: room, exists } = await FB.getRoomData(roomId);
            if (exists && room?.status === "finished") {
                await new Promise((resolve) => setTimeout(resolve, 400));
                const retry = await FB.getRoomData(roomId);
                if (retry.exists) room = retry.data;
            }

            // Skip force-connect for fresh rematch rooms — guests connect themselves when
            // they navigate to the new room. Faking connected:true causes the battle to
            // start before guests arrive (the poll trivially passes since we just wrote it).
            if (room && room.status === "waiting" && !room.matchmakingRoom && !room.isRematchRoom) {
                const playerIds = Object.keys(room.players || {});
                if (playerIds.length >= 2) {
                    const reconnectUpdates = {};
                    playerIds.forEach(pid => {
                        reconnectUpdates[`players/${pid}/connected`] = true;
                        reconnectUpdates[`players/${pid}/inBattle`] = true;
                        reconnectUpdates[`players/${pid}/onResultsScreen`] = false;
                        reconnectUpdates[`players/${pid}/ready`] = false;
                    });
                    await FB.updateRoom(roomId, reconnectUpdates);

                    // ─── Wait until both players are actually connected in Firebase ───
                    let attempts = 0;
                    const maxAttempts = 50; // 2 seconds total (100ms each)
                    let bothConnected = false;
                    while (attempts < maxAttempts && !bothConnected) {
                        await new Promise(resolve => setTimeout(resolve, 100));
                        const refreshed = await FB.getRoomData(roomId);
                        if (refreshed.exists) {
                            const players = refreshed.data.players || {};
                            const connectedCount = Object.values(players).filter(p => p.connected === true).length;
                            if (connectedCount >= 2) {
                                bothConnected = true;
                                room = refreshed.data;
                                break;
                            }
                        }
                        attempts++;
                    }
                    if (!bothConnected) {
                        throw new Error("Could not confirm both players are connected. Please try again.");
                    }
                }
            }

            if (!validateBattleStart(room, userId)) return;

            let questionData;
            try {
                this.usedQuestionSignatures.clear();
                questionData = await this.generateQuestions(1, 10, false);
            } catch (error) {
                questionData = {
                    questions: generateFallbackQuestions(FIXED_NUMBER_OF_QUESTIONS),
                };
            }

            if (!questionData.questions || questionData.questions.length !== FIXED_NUMBER_OF_QUESTIONS) {
                if (!questionData.questions) {
                    questionData = {
                        questions: generateFallbackQuestions(FIXED_NUMBER_OF_QUESTIONS),
                    };
                } else if (questionData.questions.length < FIXED_NUMBER_OF_QUESTIONS) {
                    const needed = FIXED_NUMBER_OF_QUESTIONS - questionData.questions.length;
                    questionData.questions = [
                        ...questionData.questions,
                        ...generateFallbackQuestions(needed),
                    ];
                } else {
                    questionData.questions = questionData.questions.slice(0, FIXED_NUMBER_OF_QUESTIONS);
                }
            }

            const now = Date.now();
            const playerUpdates = createBattlePlayerUpdates(room.players);
            const battleData = createBattleInitData(questionData, now);

            // Write questions to separate node (keeps room listener lightweight)
            await FB.setRoomQuestions(roomId, questionData.questions);

            // Remove questions from room update — they live in roomQuestions/{roomId} now
            delete battleData.questions;

            await FB.updateRoom(roomId, {
                ...battleData,
                ...playerUpdates,
                originalPlayerCount: Object.keys(room.players).length,
                ...Object.keys(room.players).reduce((acc, playerId) => {
                    acc[`players/${playerId}/battleStarted`] = true;
                    return acc;
                }, {})
            });

            this.startQuestion(roomId, 0, questionData.questions[0]);
        } catch (error) {
            console.error("[startBattle] Error:", error.message);
            throw error;
        }
    }

    async submitAnswer(roomId, questionIndex, userAnswer, localRoomData = null, currentQuestion = null) {
        try {
            const userId = this.userId || await FB.getCurrentUserId();
            let room = localRoomData;

            // Only fetch from network if local data wasn't provided (fallback)
            if (!room) {
                const { data: fetchedRoom, exists } = await FB.getRoomData(roomId);
                if (!exists) return false;
                room = fetchedRoom;
            }

            if (!room || room.status !== "playing" || questionIndex !== room.currentQuestion) {
                return false;
            }

            // Use passed currentQuestion, fall back to room.questions for backward compat
            const question = currentQuestion || (room.questions && room.questions[questionIndex]);
            if (!question) return false;

            const currentPlayer = room.players[userId] || {};
            const isCorrect = question.correctAnswer.toLowerCase() === userAnswer.toLowerCase();

            if (!isCorrect) {
                // Do not await to avoid blocking UI!
                FB.updatePlayer(roomId, userId, {
                    answer: userAnswer,
                    consecutiveCorrect: 0,
                }).catch(() => { });
                return false;
            }

            const isFirstCorrect = !room.currentWinner;
            const pointsToAdd = isFirstCorrect ? FIXED_POINT_PER_QUESTION : 0;
            const newScore = (currentPlayer.score || 0) + pointsToAdd;

            if (isFirstCorrect) {
                this.clearQuestionTimeout(roomId);
                const now = Date.now();
                const updates = {
                    [`players/${userId}/score`]: newScore,
                    [`players/${userId}/winner`]: true,
                    [`players/${userId}/answer`]: userAnswer,
                    [`players/${userId}/consecutiveCorrect`]: (currentPlayer.consecutiveCorrect || 0) + 1,
                    currentWinner: userId,
                    questionTransition: true,
                    nextQuestionStartTime: now + 1200, // 1.2s delay for instant, smooth transition
                };
                Object.keys(room.players).forEach((playerId) => {
                    if (playerId !== userId) {
                        updates[`players/${playerId}/consecutiveCorrect`] = 0;
                    }
                });

                // Fire and forget ONE single update, completely skipping the startQuestionTransition fetch!
                FB.updateRoom(roomId, updates).catch(() => { });
                return true;
            } else {
                FB.updatePlayer(roomId, userId, {
                    score: newScore,
                    answer: userAnswer,
                    consecutiveCorrect: 0,
                }).catch(() => { });
                return false;
            }
        } catch (error) {
            console.error("Submit answer error:", error);
            throw error;
        }
    }

    async moveToNextQuestion(roomId, localRoomData = null, battleQuestions = null) {
        try {
            let roomData = localRoomData;
            if (!roomData) {
                const { data, exists } = await FB.getRoomData(roomId);
                if (!exists) return;
                roomData = data;
            }
            if (roomData.questionTransition !== true) return;
            if (roomData.currentQuestion == null) return;

            this.clearQuestionTimeout(roomId);
            const nextIndex = roomData.currentQuestion + 1;
            const now = Date.now();

            // Use passed battleQuestions, fall back to room.questions for backward compat
            let questionsArray = battleQuestions;
            if (!questionsArray || questionsArray.length === 0) {
                questionsArray = Array.isArray(roomData.questions)
                    ? roomData.questions
                    : Object.values(roomData.questions || {});
            }
            // If still empty, try loading from roomQuestions node
            if (!questionsArray || questionsArray.length === 0) {
                const { data: rqData, exists: rqExists } = await FB.getRoomQuestions(roomId);
                if (rqExists && rqData) {
                    questionsArray = Array.isArray(rqData) ? rqData : Object.values(rqData);
                }
            }

            const totalQuestions = FIXED_NUMBER_OF_QUESTIONS;
            const hasMoreQuestions =
                nextIndex < totalQuestions && nextIndex < questionsArray.length;

            const playerUpdates = createPlayerResetUpdates(roomData.players);

            if (hasMoreQuestions) {
                const nextQuestion = questionsArray[nextIndex];
                const nextLevel = nextQuestion?.level || roomData.currentLevel;

                await FB.updateRoom(roomId, {
                    ...playerUpdates,
                    currentWinner: null,
                    currentQuestion: nextIndex,
                    currentLevel: nextLevel,
                    questionStartedAt: FB.serverTime(),
                    questionTransition: false,
                    nextQuestionStartTime: null,
                });
                this.startQuestion(roomId, nextIndex, nextQuestion);

            } else {
                await this.endBattle(roomId);
            }
        } catch (error) {
            console.error("[moveToNextQuestion] Error:", error);
            throw error;
        }
    }

    async endBattle(roomId) {
        try {
            // Clear all tracking state for this room
            this.clearQuestionTimeout(roomId);
            this.computerScheduledQuestions.delete(roomId);
            this.questionStartTimes.delete(roomId);
            this.activeRooms.delete(roomId);

            // NEW: Clear computer's answered questions cache
            if (this.computerOpponent) {
                this.computerOpponent.clearAnsweredQuestions(roomId);
            }

            const { data: roomData, exists } = await FB.getRoomData(roomId);

            if (!exists || !roomData?.players) {
                // Only the host should update room status
                const currentUid = FB.getCurrentUser()?.uid;
                if (roomData && roomData.hostId === currentUid) {
                    await FB.updateRoom(roomId, {
                        status: "finished",
                        finishedAt: FB.serverTime(),
                        gameEndReason: "noplayers",
                    });
                }
                return;
            }

            const playerArray = calculatePlayerScores(roomData.players);
            const winner = playerArray[0];
            const gameEndReason = roomData.gameEndReason || "questionscompleted";

            const currentUserId = await FB.getCurrentUserId();
            const isHost = roomData.hostId === currentUserId;

            const scorePromises = playerArray.map((player) =>
                this.updateUserScore(player.userId, player.score).catch(() => { }),
            );

            if (isHost) {
                // Only the host writes room-level updates (status, results, etc.)
                const playerUpdates = createFinalPlayerUpdates(playerArray);

                await Promise.all([
                    ...scorePromises,
                    FB.updateRoom(roomId, {
                        ...playerUpdates,
                        status: "finished",
                        results: playerArray,
                        gameWinner: winner.userId,
                        gameEndReason: gameEndReason,
                        finishedAt: FB.serverTime(),
                    }),
                ]);

                setTimeout(() => {
                    // Skip delete if the room was restarted as a rematch before this timer fired.
                    FB.getRoomData(roomId).then(({ data, exists }) => {
                        if (!exists || !data) return; // already gone
                        if (data.status === "playing" || data.status === "waiting") return; // rematch started
                        this.cleanupRoomComplete(roomId, "battle_completed").catch(console.error);
                    }).catch(console.error);
                }, 60000); // Extended to 60s to give players time to rematch
            } else {
                // Non-host: only update scores, skip room-level writes
                await Promise.all(scorePromises);
            }

            return playerArray;
        } catch (error) {
            console.error("endBattle Error:", error);

            // Only the host should attempt cleanup on error
            const errorUserId = FB.getCurrentUser()?.uid;
            if (errorUserId) {
                const { data: errorRoomData } = await FB.getRoomData(roomId).catch(() => ({ data: null }));
                if (errorRoomData?.hostId === errorUserId) {
                    setTimeout(() => {
                        this.cleanupRoomComplete(roomId, "battle_error").catch(console.error);
                    }, 5000);
                }
            }

            return [];
        }
    }

    async startQuestionTransition(roomId, duration = 1000) {
        try {
            this.clearQuestionTimeout(roomId);
            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || !roomData || roomData.questionTransition) return roomData?.nextQuestionStartTime || null;

            const now = Date.now();
            const nextQuestionStartTime = now + duration;
            await FB.updateRoom(roomId, {
                questionTransition: true,
                nextQuestionStartTime,
            });
            return nextQuestionStartTime;
        } catch (error) {
            console.error("Start transition error:", error);
            throw error;
        }
    }

    async toggleReady(roomId) {
        try {
            const userId = await FB.getCurrentUserId();

            if (!roomId) {
                throw new Error("No room ID provided");
            }

            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || !roomData?.players?.[userId]) {
                throw new Error("Player not found in room");
            }

            const currentReadyStatus = roomData.players[userId].ready || false;
            const newReadyStatus = !currentReadyStatus;

            await FB.updatePlayer(roomId, userId, {
                ready: newReadyStatus,
            });
        } catch (error) {
            console.error("[toggleReady] Error:", error);
            throw error;
        }
    }

    async updateUserScore(userId, scoreToAdd) {
        try {
            if (scoreToAdd <= 0) return;

            // Skip computer/AI players — they don't have real Firebase user accounts
            if (userId.startsWith('cpu_')) return;

            // OPTIMIZED: Try cached user data first (from AsyncStorage or UserListenerService)
            // to avoid a separate Firebase read just for totalPoints
            let userData = null;
            try {
                const cachedUserRaw = await AsyncStorage.getItem("userData");
                if (cachedUserRaw) {
                    const cached = JSON.parse(cachedUserRaw);
                    // Only use cache if it's for the current user
                    if (cached && (userId === this.userId || userId === FB.getCurrentUser()?.uid)) {
                        userData = cached;
                    }
                }
            } catch { /* fall through to Firebase */ }

            // Fallback to Firebase if no valid cache
            if (!userData) {
                const { data } = await FB.safeGet(FB.getUserStatsRef(userId));
                userData = data;
            }

            const currentTotalPoints = userData?.totalPoints || 0;
            const newTotalPoints = currentTotalPoints + scoreToAdd;

            let newStreak;
            const streakResult = await updateUserStreak();
            if (streakResult.increased) {
                newStreak = streakResult.streak;
            }

            await FB.updateUserData(userId, {
                totalPoints: newTotalPoints,
            });

            // Update lightweight leaderboard entry
            FB.updateLeaderboardEntry(userId, {
                username: userData?.username || "Unknown",
                fullName: userData?.fullName || "Unknown",
                highScore: Math.max(newTotalPoints, userData?.highScore || 0),
                highScoreTime: Date.now(),
            }).catch(() => {});

            if (!streakResult.alreadyPlayedToday) {
                await AsyncStorage.setItem("showStreakPopup", "true");
            }
        } catch (error) {
            console.error("Update user score error:", error);
        }
    }

    // ==================== LISTENER OPERATIONS ====================

    addRoomListener(roomId, callback) {
        return this.listenToRoom(roomId, callback);
    }

    listenToRoom(roomId, callback) {
        if (!roomId) {
            console.warn("listenToRoom: No roomId provided");
            return () => { };
        }

        this.removeRoomListener(roomId);

        const unsubscribe = FB.listenToRoom(roomId, async (roomData) => {
            const roomIdStr = String(roomId);

            // Use memory cache — avoids AsyncStorage read on every room update
            if (isRoomBlocked(roomIdStr)) {
                this.removeRoomListener(roomId);
                return;
            }
            // If cache not loaded yet, do a one-time load (only on first callback)
            if (_blockedRoomsCache === null) {
                await getBlockedRooms();
                if (isRoomBlocked(roomIdStr)) {
                    this.removeRoomListener(roomId);
                    return;
                }
            }

            if (roomData && roomData.players && roomData.status === "playing") {
                const userId = this.userId || FB.getCurrentUser()?.uid;
                if (
                    userId &&
                    (!roomData.players[userId] ||
                        roomData.players[userId].connected === false)
                ) {
                    this.removeRoomListener(roomId);
                    return;
                }
            }

            this.handleRoomUpdate(roomId, roomData, callback);
        });

        this.listeners.set(roomId, {
            ref: FB.getRoomRef(roomId),
            handler: unsubscribe,
        });

        return () => {
            this.removeRoomListener(roomId);
        };
    }

    handleRoomUpdate(roomId, roomData, callback) {
        if (!roomData) {
            callback(null);
            return;
        }

        if (roomData.status === "playing" && roomData.players) {
            const connectedPlayers = Object.values(roomData.players).filter(
                (p) => p.connected,
            );
            if (
                connectedPlayers.length < 2 &&
                roomData.gameEndReason !== "insufficient_players"
            ) {
                // roomId is passed from the listenToRoom closure — never undefined.
                // (roomData.roomId doesn't exist in Firebase payloads, and
                //  Object.keys(Map) always returns [] so was always undefined.)
                this.endBattleInsufficientPlayers(roomId).catch(console.error);
            }
        }

        callback(roomData);
    }

    async endBattleInsufficientPlayers(roomId) {
        try {
            const { data: roomData, exists } = await FB.getRoomData(roomId);
            if (!exists || roomData.status === "finished") return;

            const userId = FB.getCurrentUser()?.uid;
            if (roomData.hostId !== userId) return;

            const playerArray = calculatePlayerScores(roomData.players);
            const playerUpdates = createFinalPlayerUpdates(playerArray);

            await FB.updateRoom(roomId, {
                ...playerUpdates,
                status: "finished",
                results: playerArray,
                gameEndReason: "insufficient_players",
                finishedAt: FB.serverTime(),
            });
        } catch (error) {
            console.error("[endBattleInsufficientPlayers] Error:", error);
        }
    }

    removeRoomListener(roomId) {
        const listener = this.listeners.get(roomId);
        if (listener) {
            try {
                if (typeof listener.handler === "function") {
                    listener.handler(); // Call unsubscribe function
                }
            } catch (error) {
                console.warn("Error removing listener:", error);
            }
        }
        this.listeners.delete(roomId);
        this.activeRooms.delete(roomId);

        if (this.currentRoomId === roomId) {
            this.currentRoomId = null;
        }
    }

    // ==================== CLEANUP OPERATIONS ====================

    async resetUserBattleState() {
        try {
            const user = FB.getCurrentUser();
            if (!user) return;

            this.listeners.forEach((listener) => {
                try {
                    if (typeof listener.handler === "function") {
                        listener.handler();
                    }
                } catch (error) { }
            });
            this.listeners.clear();
            this.activeRooms.clear();

            const cleanupPromises = [];

            const userRoomsPromise = FB.safeGet(FB.getUserRoomsRef(user.uid))
                .then(async ({ data: userRooms, exists }) => {
                    if (exists && userRooms) {
                        const roomCleanupPromises = [];

                        for (const roomId of Object.keys(userRooms)) {
                            roomCleanupPromises.push(
                                FB.removePlayer(roomId, user.uid).catch(() => { }),
                            );
                        }

                        await Promise.all([
                            ...roomCleanupPromises,
                            FB.safeRemove(FB.getUserRoomsRef(user.uid)).catch(() => { }),
                        ]);
                    }
                })
                .catch(() => { });

            const presencePromise = FB.removeUserPresence(user.uid).catch(() => { });

            const storagePromise = AsyncStorage.getAllKeys()
                .then(async (keys) => {
                    const battleKeys = keys.filter(
                        (key) =>
                            key.includes("battle") ||
                            (key.includes("room") && !key.includes("blockedRooms")) ||
                            key.includes("currentBattleId") ||
                            key.includes("playerData"),
                    );

                    if (battleKeys.length > 0) {
                        await AsyncStorage.multiRemove(battleKeys);
                    }
                })
                .catch(() => { });

            cleanupPromises.push(userRoomsPromise, presencePromise, storagePromise);

            await Promise.allSettled(cleanupPromises);
        } catch (error) {
            console.warn(
                "⚠️ Battle state reset completed with some errors:",
                error.message,
            );
        }
    }

    async cleanupRoom(roomId, reason = "manual") {
        try {
            // Clear question timeout
            this.clearQuestionTimeout(roomId);

            // Clean up computer opponent for this room
            this.cleanupComputerOpponent(roomId);

            // Clear all tracking maps
            this.computerScheduledQuestions.delete(roomId);
            this.questionStartTimes.delete(roomId);

            // Defensive host check: only the host should perform Firebase delete operations
            const userId = FB.getCurrentUser()?.uid;
            const { data: roomData } = await FB.getRoomData(roomId);
            
            // If room is already gone, still clean up roomQuestions (any authenticated user can do this)
            if (!roomData) {
                await FB.safeRemove(FB.getRoomQuestionsRef(roomId));
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }
            
            if (userId !== roomData.hostId) {
                // Non-host: perform only local cleanup, skip Firebase operations
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            await Promise.all([
                FB.deleteRoom(roomId),
                FB.safeRemove(FB.getRoomQuestionsRef(roomId)),
            ]);
            this.removeRoomListener(roomId);
            this.activeRooms.delete(roomId);


        } catch (error) {
            console.error("[cleanupRoom] Error:", error);
        }
    }

    async cleanupRoomComplete(roomId, reason = "battle_ended") {
        try {
            const { data: roomData, exists } = await FB.getRoomData(roomId);

            if (!exists || !roomData) {
                // Room already deleted — still clean up roomQuestions if they exist
                await FB.safeRemove(FB.getRoomQuestionsRef(roomId));
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            // Defensive host check: only the host should perform Firebase cleanup
            const userId = FB.getCurrentUser()?.uid;
            if (userId !== roomData.hostId) {
                // Non-host: perform only local cleanup, skip Firebase call
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            const playerIds = roomData.players ? Object.keys(roomData.players) : [];
            await FB.cleanupRoomComplete(roomId, playerIds);

            this.removeRoomListener(roomId);
            this.activeRooms.delete(roomId);
        } catch (error) {
            console.warn(`⚠️ Room cleanup completed with errors:`, error.message);
        }
    }

    async removeUserFromAllRooms(userId) {
        try {
            this.listeners.forEach((listener) => {
                try {
                    if (typeof listener.handler === "function") {
                        listener.handler();
                    }
                } catch (error) {
                    console.warn("Error removing listener:", error);
                }
            });
            this.listeners.clear();
            this.activeRooms.clear();

            await FB.removeUserFromAllRooms(userId);
        } catch (error) {
            console.error("[removeUserFromAllRooms] Error:", error);
        }
    }

    async updatePlayerConnection(roomId, connected = true) {
        try {
            const userId = await FB.getCurrentUserId();

            if (!connected) {
                await FB.updatePlayer(roomId, userId, {
                    connected: false,
                    lastActivity: Date.now(),
                });
                return;
            }

            // Reconnecting — check if we need to take over as host
            const { data: roomData } = await FB.getRoomData(roomId);
            if (
                roomData &&
                roomData.status === "waiting" &&
                connected === true &&
                roomData.hostId !== userId &&
                roomData.players?.[roomData.hostId]?.connected === false
            ) {
                await FB.updateRoom(roomId, {
                    hostId: userId,
                    [`players/${userId}/isHost`]: true,
                });
            }

            await FB.updatePlayerConnection(roomId, userId, connected);
        } catch (error) {
            console.warn("Update player connection error:", error);
        }
    }

    cleanup() {
        this.listeners.forEach((listener) => {
            try {
                if (typeof listener.handler === "function") {
                    listener.handler();
                }
            } catch (error) {
                console.error("Error removing listener:", error);
            }
        });

        this.listeners.clear();
        this.activeRooms.clear();

        // Clear all question timeouts
        this.questionTimeouts.forEach((timeoutId) => {
            clearTimeout(timeoutId);
        });
        this.questionTimeouts.clear();

        // Clear computer opponent and all tracking
        this.cleanupComputerOpponent();

        // Clear all tracking maps
        this.computerScheduledQuestions.clear();
        this.questionStartTimes.clear();

        if (this.userPresenceRef) {
            try {
                // Only attempt presence removal if user is still authenticated
                const currentUser = FB.getCurrentUser();
                if (currentUser) {
                    FB.safeRemove(this.userPresenceRef).catch(() => {});
                }
            } catch (error) {
                // Silently ignore — auth may already be gone
            }
            this.userPresenceRef = null;
        }

        if (this.questionCache.size > 5) {
            const entries = Array.from(this.questionCache.entries());
            this.questionCache.clear();
            entries.slice(-2).forEach(([key, value]) => {
                this.questionCache.set(key, value);
            });
        }

        if (this.usedQuestionSignatures.size > 50) {
            const signatures = Array.from(this.usedQuestionSignatures);
            this.usedQuestionSignatures = new Set(
                signatures.slice(-FIXED_NUMBER_OF_QUESTIONS),
            );
        }

        this.userId = null;
        this.isInitialized = false;
    }

    // ==================== COMPUTER OPPONENT METHODS ====================

    async createComputerOpponent(roomId) {
        try {


            this.computerOpponent = new ComputerOpponent();
            const opponentData = this.computerOpponent.createPlayerData();
            this.isComputerBattle = true;

            await FB.addPlayerToRoom(
                roomId,
                this.computerOpponent.userId,
                opponentData,
            );

            return {
                success: true,
                opponentUserId: this.computerOpponent.userId,
                opponentName: this.computerOpponent.name,
            };
        } catch (error) {
            console.error("[BattleManager] Error creating computer opponent:", error);
            this.isComputerBattle = false;
            return { success: false, error };
        }
    }

    scheduleComputerAnswer(roomId, currentQuestion, questionIndex) {
        if (!this.computerOpponent || !this.isComputerBattle) {

            return;
        }

        // Validate parameters strictly
        if (!roomId || !currentQuestion || typeof questionIndex !== 'number') {
            console.error('[BattleManager] Invalid parameters:', {
                roomId: !!roomId,
                hasQuestion: !!currentQuestion,
                questionIndex: questionIndex,
                questionIndexType: typeof questionIndex
            });
            return;
        }

        // Prevent duplicate scheduling for same question
        const lastScheduled = this.computerScheduledQuestions.get(roomId);
        if (lastScheduled === questionIndex) {
            return;
        }

        // Get question start time (set by startQuestion)
        const questionStartTime = this.questionStartTimes.get(roomId);
        if (!questionStartTime) {
            console.error('[BattleManager] No question start time found, using current time');
        }


        // Mark as scheduled BEFORE calling to prevent race conditions
        this.computerScheduledQuestions.set(roomId, questionIndex);

        // Pass 4th parameter: questionStartTime for precise timing
        this.computerOpponent.scheduleAnswer(
            roomId,
            currentQuestion,
            questionIndex,
            questionStartTime || Date.now()
        );
    }

    startQuestion(roomId, questionIndex, questionData) {
        // Record exact start time
        const startTime = Date.now();
        this.questionStartTimes.set(roomId, startTime);



        // Schedule computer answer if in computer battle
        if (this.isComputerBattle && this.computerOpponent && questionData) {
            this.scheduleComputerAnswer(roomId, questionData, questionIndex);
        }

        // Start the 15-second timeout for auto-advance
        this.startQuestionTimeout(roomId, questionIndex);
    }

    startQuestionTimeout(roomId, questionIndex) {
        this.clearQuestionTimeout(roomId);
        const timeoutId = setTimeout(async () => {
            try {
                const { data: roomData, exists } = await FB.getRoomData(roomId);
                if (!exists || !roomData || roomData.status !== "playing") return;
                if (
                    roomData.currentQuestion === questionIndex &&
                    !roomData.currentWinner &&
                    !roomData.questionTransition
                ) {
                    await this.startQuestionTransition(roomId, 1000);
                }
            } catch (error) {
                console.error("BattleManager: Error in question safety timeout", error);
            }
        }, (QUESTION_TIME_LIMIT + 1) * 1000);
        this.questionTimeouts.set(roomId, timeoutId);
    }

    /**
     * Clear the question timeout for a room
     */
    clearQuestionTimeout(roomId) {
        const timeoutId = this.questionTimeouts.get(roomId);
        if (timeoutId) {
            clearTimeout(timeoutId);
            this.questionTimeouts.delete(roomId);

        }
    }

    isCurrentBattleWithComputer() {
        return this.isComputerBattle;
    }

    cleanupComputerOpponent(roomId) {
        if (this.computerOpponent) {
            this.computerOpponent.cleanup();
            this.computerOpponent = null;
            this.isComputerBattle = false;

            // Clear all tracking for this room
            if (roomId) {
                this.computerScheduledQuestions.delete(roomId);
                this.questionStartTimes.delete(roomId);
                this.questionTimeouts.delete(roomId);
                this.computerOpponent?.clearAnsweredQuestions(roomId);
            }


        }
    }

    /**
     * Clean up all per-room state from Maps after a battle ends or room is left.
     * Call this whenever a room session is fully complete (after results, after leave, etc.)
     */
    cleanupBattleSession(roomId) {
        if (!roomId) return;
        this.clearQuestionTimeout(roomId);
        this.listeners.delete(roomId);
        this.activeRooms.delete(roomId);
        this.computerScheduledQuestions.delete(roomId);
        this.questionStartTimes.delete(roomId);
        if (this.computerOpponent) {
            this.computerOpponent.clearAnsweredQuestions(roomId);
        }
    }

    /**
     * Clear stale question cache entries older than CACHE_DURATION.
     * Called automatically when generating new questions.
     */
    pruneQuestionCache() {
        const now = Date.now();
        if (now - this.lastCacheTime > CACHE_DURATION) {
            this.questionCache.clear();
            this.usedQuestionSignatures.clear();
        }
    }
}

export const battleManager = new BattleManager();
export { isRoomBlocked, addBlockedRoom, getBlockedRooms, invalidateBlockedRoomsCache };
