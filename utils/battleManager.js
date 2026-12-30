import AsyncStorage from "@react-native-async-storage/async-storage";
import ComputerOpponent from "./computerOpponent";
import * as FB from "./firebaseService";
import * as FS from "./firestoreService";
import { getQuizzesForLevels } from "./QuizCacheService";
import { updateUserStreak } from "./streakManager";
import { retryPendingWrites } from "./scoreWriter";
import { markUserPlayedMode } from "./uniquePlayerTracker";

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
        gameStartedAt: now,
        questionStartedAt: now,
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
    const seen = new Set(); // levels sharing a sheet contain the same questions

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
                    const key = String(q.questionText).replace(/\s+/g, "").toLowerCase();
                    if (q.questionText && q.correctAnswer !== undefined && !seen.has(key)) {
                        seen.add(key);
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
                retryPendingWrites().catch(() => { });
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
            // Fast path: Fetch 25 lightweight sampled questions via dedicated API (3.5 KB vs 10 levels)
            try {
                const { getQuestions } = await import("./quizQuestionProvider");
                const apiQuestions = await getQuestions();
                if (Array.isArray(apiQuestions) && apiQuestions.length === FIXED_NUMBER_OF_QUESTIONS) {
                    const result = {
                        questions: apiQuestions,
                        levelInfo: [],
                        totalLevels: maxLevels,
                    };
                    this.questionCache.set(cacheKey, result);
                    this.lastCacheTime = now;
                    return result;
                }
            } catch (apiErr) {
                console.warn("[BattleManager] Battle questions API fallback:", apiErr);
            }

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

            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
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

    async createRoom(roomName, maxPlayers = 4, { forBot = false } = {}) {
        try {
            await this.ensureInitialized();

            const userId = await FB.getCurrentUserId();
            // Use cached user data (UserListenerService or AsyncStorage) to avoid Firebase read
            const { default: UserListenerService } = await import("./UserListenerService");
            let userData = UserListenerService.getInstance().getLastData();
            if (!userData || !userData.username) {
                try {
                    const raw = await AsyncStorage.getItem("userData");
                    if (raw) userData = JSON.parse(raw);
                } catch { }
            }
            if (!userData || !userData.username) {
                userData = await FB.getUserData(userId); // fallback only if both caches empty
            }

            const playerData = createPlayerData({ ...userData, userId }, true);

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (forBot) {
                this.isComputerBattle = true;

                const roomData = {
                    roomName: roomName || "Battle Room",
                    hostId: userId,
                    status: "waiting",
                    maxPlayers: maxPlayers,
                    originalPlayerCount: 1,
                    players: {
                        [userId]: {
                            ...playerData,
                            ready: false,
                        },
                    },
                };

                // safePush auto-adds createdAt and lastActivity server timestamps
                const result = await FB.createRoom(roomData);
                if (!result.success) {
                    throw result.error || new Error("Failed to create bot battle room");
                }
                const roomId = result.key;

                markUserPlayedMode("botBattle", userId);

                return { roomId, roomCode: null, roomData: { ...roomData, hostId: userId } };
            }

            // ─── Human battle: use Firestore ───
            const roomCode = await FS.generateUniqueRoomCode();
            const roomId = FS.generateRoomId();

            const { success, error } = await FS.createRoomDocument(roomId, {
                code: roomCode,
                hostId: userId,
                roomName: roomName || "Battle Room",
                maxPlayers: maxPlayers,
                players: {
                    [userId]: {
                        ...playerData,
                        ready: false,
                    },
                },
            });

            if (!success) {
                throw error || new Error("Failed to create room");
            }

            markUserPlayedMode("friendBattle", userId);

            // Keep RTDB userRooms tracking for existing app references
            FB.safeUpdate(FB.getUserRoomsRef(userId, roomId), { joined: true }).catch(() => { });

            const roomData = {
                roomName: roomName || "Battle Room",
                code: roomCode,
                hostId: userId,
                status: "waiting",
                maxPlayers: maxPlayers,
                originalPlayerCount: 1,
                players: {
                    [userId]: {
                        ...playerData,
                        ready: false,
                    },
                },
            };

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

            // Look up the room by code in Firestore (case-insensitive, normalizes to uppercase)
            const result = await FS.getRoomByCode(roomCode);

            if (!result) {
                throw new Error("Room not found or expired");
            }

            const { roomId, data: roomData } = result;

            // Validate room state: status, capacity
            validateRoomForJoining(roomData, userId);

            // Check for duplicate join
            const currentPlayers = Object.keys(roomData.players || {});
            if (currentPlayers.includes(userId)) {
                throw new Error("Already in this room");
            }

            // Use cached user data to avoid Firebase read
            const { default: UserListenerService } = await import("./UserListenerService");
            let userData = UserListenerService.getInstance().getLastData();
            if (!userData || !userData.username) {
                try {
                    const raw = await AsyncStorage.getItem("userData");
                    if (raw) userData = JSON.parse(raw);
                } catch { }
            }
            if (!userData || !userData.username) {
                userData = await FB.getUserData(userId); // fallback only if both caches empty
            }
            const playerData = createPlayerData({ ...userData, userId });

            // Add player to Firestore room document
            await FS.addPlayerToRoom(roomId, userId, playerData);
            markUserPlayedMode("friendBattle", userId);

            // Keep RTDB userRooms tracking for existing app references
            FB.safeUpdate(FB.getUserRoomsRef(userId, roomId), { joined: true }).catch(() => { });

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

            // Use cached user data to avoid Firebase read
            const { default: UserListenerService } = await import("./UserListenerService");
            let cachedUserData = UserListenerService.getInstance().getLastData();

            // Load blocked rooms cache and match search in parallel
            const [matchResult, blockedRooms] = await Promise.all([
                FS.findAvailableMatch(userId),
                getBlockedRooms(),
            ]);

            // Fallback to Firebase only if cache is empty
            const userData = (cachedUserData && cachedUserData.username)
                ? cachedUserData
                : await FB.getUserData(userId);

            // Filter out blocked rooms from matchmaking result
            let foundMatch = matchResult;
            if (foundMatch && blockedRooms.has(foundMatch.roomId)) {
                foundMatch = null;
            }

            if (foundMatch) {
                // JOIN existing room via Firestore
                const playerData = createPlayerData({ ...userData, userId }, false, true);
                playerData.ready = true;
                await FS.addPlayerToRoom(foundMatch.roomId, userId, playerData);

                // Keep RTDB userRooms tracking for existing app references
                FB.safeUpdate(FB.getUserRoomsRef(userId, foundMatch.roomId), { joined: true }).catch(() => { });

                return { roomId: foundMatch.roomId, isHost: false };
            }

            // No match found — CREATE a new room + matchmaking entry
            const roomCode = await FS.generateUniqueRoomCode();
            const roomId = FS.generateRoomId();

            const hostPlayerData = createPlayerData({ ...userData, userId }, true);
            hostPlayerData.ready = true;

            const { success, error } = await FS.createRoomDocument(roomId, {
                code: roomCode,
                hostId: userId,
                roomName: "Random Battle",
                maxPlayers: maxPlayers,
                players: {
                    [userId]: hostPlayerData,
                },
            });
            if (!success) throw error || new Error("Failed to create matchmaking room");

            // Mark the room as a matchmaking room
            await FS.updateRoom(roomId, { matchmakingRoom: true });

            // Create matchmaking entry so other players can find this room
            await FS.createMatchmakingEntry(roomId, {
                roomId,
                hostId: userId,
                status: "waiting",
                playerCount: 1,
                maxPlayers: maxPlayers,
                createdAt: null, // serverTimestamp applied by createMatchmakingEntry
                lastActivity: null, // serverTimestamp applied by createMatchmakingEntry
            });

            // Keep RTDB userRooms tracking for existing app references
            FB.safeUpdate(FB.getUserRoomsRef(userId, roomId), { joined: true }).catch(() => { });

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

            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
            if (!exists) {
                return;
            }

            if (roomData.status === "playing") {
                return await this.leaveDuringBattle(roomId);
            }

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
                if (roomData.players?.[userId]) {
                    await FB.removePlayer(roomId, userId);
                }
                const remainingPlayers = Object.keys(roomData.players || {}).filter(
                    (id) => id !== userId,
                );
                if (remainingPlayers.length === 0 && userId === roomData.hostId) {
                    await this.cleanupRoom(roomId, "no_players_left");
                }
                return;
            }

            // During waiting phase: remove player from Firestore room (Req 10.2)
            if (roomData.players?.[userId]) {
                await FS.removePlayerFromRoom(roomId, userId);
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
                    if (typeof listener.handler === "function") {
                        listener.handler(); // Call Firestore unsubscribe
                    }
                    this.listeners.delete(listenerRoomId);
                }
            });

            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
            if (!exists || !roomData) {
                return [];
            }

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
                const isHost = roomData.hostId === userId;

                // Mark player as disconnected in RTDB
                if (roomData.players?.[userId]) {
                    await FB.updatePlayer(roomId, userId, { connected: false });
                }

                // End the battle via RTDB
                const playerArray = calculatePlayerScores(roomData.players);
                const endReason = isHost ? "host_left" : "insufficient_players";

                await FB.updateRoom(roomId, {
                    status: "finished",
                    results: playerArray,
                    gameEndReason: endReason,
                    finishedAt: FB.serverTime(),
                });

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

                return playerArray;
            }

            const isHost = roomData.hostId === userId;
            const connectedPlayers = Object.values(roomData.players || {}).filter(
                (p) => p.connected !== false,
            );
            const playerCount = connectedPlayers.length;

            if (!isHost && (playerCount === 3 || playerCount === 4)) {
                let rid = String(roomId);
                await addBlockedRoom(rid);

                // Remove player from Firestore room (Req 10.2)
                await FS.removePlayerFromRoom(roomId, userId);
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

            // Mark player as disconnected in Firestore (Req 10.3)
            if (roomData.players?.[userId]) {
                await FS.updatePlayerInRoom(roomId, userId, { connected: false });
            }

            const remainingPlayers = Object.values(roomData.players || {}).filter(
                (player) => player.userId !== userId && player.connected !== false,
            );

            if (remainingPlayers.length < 2 || isHost) {
                const playerArray = calculatePlayerScores(roomData.players);
                const endReason = isHost ? "host_left" : "insufficient_players";

                if (isHost) {
                    // Use Firestore to update room status
                    await FS.updateRoom(roomId, {
                        status: "finished",
                        results: playerArray,
                        gameEndReason: endReason,
                        finishedAt: FS.firestoreServerTimestamp(),
                    });
                }

                return playerArray;
            }

            // Remove player from Firestore room
            await FS.removePlayerFromRoom(roomId, userId);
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

            const { data: roomData, exists } = await FS.getRoomDocument(roomId);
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

            // Convert player resets to Firestore dot-notation for human battles
            const firestorePlayerResets = {};
            for (const [key, value] of Object.entries(playerResetUpdates)) {
                firestorePlayerResets[key.replace(/\//g, '.')] = value;
            }

            await FS.updateRoom(roomId, {
                ...firestorePlayerResets,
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

            const { data: roomData, exists } = await FS.getRoomDocument(roomId);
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
                reconnectUpdates[`players.${pid}.connected`] = true;
            });
            await FS.updateRoom(roomId, reconnectUpdates);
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
                playerResets[`players.${pid}.score`] = 0;
                playerResets[`players.${pid}.answer`] = "";
                playerResets[`players.${pid}.winner`] = false;
                playerResets[`players.${pid}.finalScore`] = 0;
                playerResets[`players.${pid}.isWinner`] = false;
                playerResets[`players.${pid}.placement`] = null;
                playerResets[`players.${pid}.consecutiveCorrect`] = 0;
                playerResets[`players.${pid}.battleStarted`] = true;
                playerResets[`players.${pid}.ready`] = false;
                playerResets[`players.${pid}.connected`] = true;
                playerResets[`players.${pid}.onResultsScreen`] = false;
                playerResets[`players.${pid}.inBattle`] = true;
            });

            // Write questions to Firestore roomQuestions collection
            await FS.setRoomQuestions(roomId, questionData.questions, userId);

            await FS.updateRoom(roomId, {
                ...playerResets,
                status: "playing",
                currentQuestion: 0,
                currentLevel: 1,
                totalQuestions: FIXED_NUMBER_OF_QUESTIONS,
                questionTimeLimit: QUESTION_TIME_LIMIT,
                gameStartedAt: now,
                questionStartedAt: now,
                questionTransition: false,
                nextQuestionStartTime: null,
                currentWinner: null,
                gameEndReason: null,
                gameWinner: null,
                finishedAt: null,
                results: null,
                originalPlayerCount: playerIds.length,
                rematchAt: now,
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
            const { data: oldRoom, exists } = this.isComputerBattle
                ? await FB.getRoomData(oldRoomId)
                : await FS.getRoomDocument(oldRoomId);
            if (!exists || !oldRoom) throw new Error("Original room not found");

            // Use UserListenerService cache (0 Firebase reads) — falls back to getUserData only if cache empty
            let userData = null;
            try {
                const { default: UserListenerService } = await import('./UserListenerService');
                userData = UserListenerService.getInstance().getLastData();
            } catch (_) {}
            if (!userData || !userData.username) {
                userData = await FB.getUserData(userId);
            }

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
                // If player already has username/name from old room results/players, skip FB.getUserData network read
                if (pid === userId) {
                    uData = userData;
                } else if (!pdata?.username && !pdata?.name) {
                    try {
                        // Only fetch username + avatar subfields — avoids downloading full profile node (which could contain legacy contacts)
                        const [nameRes, avatarRes] = await Promise.all([
                            FB.safeGet(FB.getUserProfileFieldRef(pid, "username")),
                            FB.safeGet(FB.getUserProfileFieldRef(pid, "avatar")),
                        ]);
                        uData = {
                            username: nameRes.success ? nameRes.data : null,
                            avatar: avatarRes.success ? avatarRes.data : 0,
                        };
                    } catch (e) { }
                }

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

            const newRoomId = FS.generateRoomId();
            const newRoomCode = await FS.generateUniqueRoomCode();

            const { success, error } = await FS.createRoomDocument(newRoomId, {
                code: newRoomCode,
                hostId: userId,
                roomName: oldRoom.roomName || "Battle Room",
                maxPlayers: oldRoom.maxPlayers || 2,
                players: realPlayers,
            });
            if (!success) throw error || new Error("Failed to create rematch room");

            // Mark it as a rematch room
            await FS.updateRoom(newRoomId, {
                isRematchRoom: true,
                previousRoomId: oldRoomId,
            });

            // Write rematchRoomId BEFORE host navigates away, so all guests still listening get it
            await FS.updateRoom(oldRoomId, { rematchRoomId: newRoomId });
            return { newRoomId, roomCode: newRoomCode };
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

            // Use Firestore for human battles, RTDB for bot battles
            let room, exists;
            if (this.isComputerBattle) {
                const result = await FB.getRoomData(roomId);
                room = result.data;
                exists = result.exists;
            } else {
                const result = await FS.getRoomDocument(roomId);
                room = result.data;
                exists = result.exists;
            }

            if (!exists) throw new Error("Room not found");

            if (exists && room?.status === "finished") {
                await new Promise((resolve) => setTimeout(resolve, 400));
                const retry = this.isComputerBattle
                    ? await FB.getRoomData(roomId)
                    : await FS.getRoomDocument(roomId);
                if (retry.exists) room = retry.data;
            }

            // ─── Bot battle guard: bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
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
                        questionData = { questions: generateFallbackQuestions(FIXED_NUMBER_OF_QUESTIONS) };
                    } else if (questionData.questions.length < FIXED_NUMBER_OF_QUESTIONS) {
                        const needed = FIXED_NUMBER_OF_QUESTIONS - questionData.questions.length;
                        questionData.questions = [...questionData.questions, ...generateFallbackQuestions(needed)];
                    } else {
                        questionData.questions = questionData.questions.slice(0, FIXED_NUMBER_OF_QUESTIONS);
                    }
                }

                const playerUpdates = createBattlePlayerUpdates(room.players);
                const battleStartedFlags = {};
                Object.keys(room.players).forEach(playerId => {
                    battleStartedFlags[`players/${playerId}/battleStarted`] = true;
                });

                // Store questions in RTDB (not Firestore)
                await FB.setRoomQuestions(roomId, questionData.questions);

                // Update room via RTDB with all battle init fields + player resets
                // Questions are in roomQuestions/{roomId} — never bloat the room object itself
                await FB.updateRoom(roomId, {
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
                    originalPlayerCount: Object.keys(room.players).length,
                    ...playerUpdates,
                    ...battleStartedFlags,
                });

                this.startQuestion(roomId, 0, questionData.questions[0]);
                return;
            }

            // ─── Human battle: use Firestore ───

            // Skip force-connect for fresh rematch rooms — guests connect themselves when
            // they navigate to the new room. Faking connected:true causes the battle to
            // start before guests arrive (the poll trivially passes since we just wrote it).
            if (room && room.status === "waiting" && !room.matchmakingRoom && !room.isRematchRoom) {
                const playerIds = Object.keys(room.players || {});
                if (playerIds.length >= 2) {
                    // Use Firestore dot-notation for player paths
                    const reconnectUpdates = {};
                    playerIds.forEach(pid => {
                        reconnectUpdates[`players.${pid}.connected`] = true;
                        reconnectUpdates[`players.${pid}.inBattle`] = true;
                        reconnectUpdates[`players.${pid}.onResultsScreen`] = false;
                        reconnectUpdates[`players.${pid}.ready`] = false;
                    });
                    await FS.updateRoom(roomId, reconnectUpdates);

                    // ─── Wait until both players are actually connected in Firestore ───
                    let attempts = 0;
                    const maxAttempts = 50; // 2 seconds total (100ms each)
                    let bothConnected = false;
                    while (attempts < maxAttempts && !bothConnected) {
                        await new Promise(resolve => setTimeout(resolve, 100));
                        const refreshed = await FS.getRoomDocument(roomId);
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

            // Store questions in Firestore roomQuestions collection (separate from room doc)
            await FS.setRoomQuestions(roomId, questionData.questions, userId);

            // Remove questions from room update — they live in roomQuestions/{roomId}
            delete battleData.questions;

            // Convert player updates from RTDB slash-notation to Firestore dot-notation
            const firestorePlayerUpdates = {};
            for (const [key, value] of Object.entries(playerUpdates)) {
                firestorePlayerUpdates[key.replace(/\//g, '.')] = value;
            }

            // Build battleStarted flags using Firestore dot-notation
            const battleStartedFlags = {};
            Object.keys(room.players).forEach(playerId => {
                battleStartedFlags[`players.${playerId}.battleStarted`] = true;
                battleStartedFlags[`players.${playerId}.connected`] = true;
                battleStartedFlags[`players.${playerId}.inBattle`] = true;
            });

            // Single Firestore updateRoom call with all battle init fields + player resets
            await FS.updateRoom(roomId, {
                ...battleData,
                ...firestorePlayerUpdates,
                originalPlayerCount: Object.keys(room.players).length,
                ...battleStartedFlags,
            });

            // Delete matchmaking entry when room transitions to "playing" (Requirement 9.4)
            if (room.matchmakingRoom) {
                FS.deleteMatchmakingEntry(roomId).catch(() => { });
            }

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
                const { data: fetchedRoom, exists } = this.isComputerBattle
                    ? await FB.getRoomData(roomId)
                    : await FS.getRoomDocument(roomId);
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

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
                if (!isCorrect) {
                    FB.updatePlayer(roomId, userId, {
                        answer: userAnswer,
                        winner: false,
                    }).catch(() => { });
                    return false;
                }

                const isFirstCorrect = !room.currentWinner;
                if (isFirstCorrect) {
                    this.clearQuestionTimeout(roomId);
                    const newScore = (currentPlayer.score || 0) + FIXED_POINT_PER_QUESTION;
                    const updates = {
                        [`players/${userId}/score`]: newScore,
                        [`players/${userId}/winner`]: true,
                        [`players/${userId}/answer`]: userAnswer,
                        [`players/${userId}/consecutiveCorrect`]: (currentPlayer.consecutiveCorrect || 0) + 1,
                        currentWinner: userId,
                        questionTransition: true,
                        nextQuestionStartTime: Date.now() + 1200,
                    };
                    Object.keys(room.players).forEach((playerId) => {
                        if (playerId !== userId) {
                            updates[`players/${playerId}/consecutiveCorrect`] = 0;
                        }
                    });
                    FB.updateRoom(roomId, updates).catch(() => { });
                    return true;
                } else {
                    FB.updatePlayer(roomId, userId, {
                        answer: userAnswer,
                        winner: false,
                        consecutiveCorrect: 0,
                    }).catch(() => { });
                    return false;
                }
            }

            // ─── Human battle: use Firestore ───

            if (!isCorrect) {
                // Wrong answer: update only the submitting player's path
                FS.updatePlayerInRoom(roomId, userId, {
                    answer: userAnswer,
                    winner: false,
                }).catch(() => { });
                return false;
            }

            const isFirstCorrect = !room.currentWinner;

            if (isFirstCorrect) {
                // First correct answer: combine answer + winner + score + currentWinner in ONE write
                this.clearQuestionTimeout(roomId);
                const newScore = (currentPlayer.score || 0) + FIXED_POINT_PER_QUESTION;
                const now = Date.now();
                const updates = {
                    [`players.${userId}.score`]: newScore,
                    [`players.${userId}.winner`]: true,
                    [`players.${userId}.answer`]: userAnswer,
                    [`players.${userId}.consecutiveCorrect`]: (currentPlayer.consecutiveCorrect || 0) + 1,
                    currentWinner: userId,
                    questionTransition: true,
                    nextQuestionStartTime: now + 1200, // 1.2s delay for instant, smooth transition
                };
                Object.keys(room.players).forEach((playerId) => {
                    if (playerId !== userId) {
                        updates[`players.${playerId}.consecutiveCorrect`] = 0;
                    }
                });

                // Fire and forget ONE single Firestore update
                FS.updateRoom(roomId, updates).catch(() => { });
                return true;
            } else {
                // Late correct answer: record the answer but award no points
                FS.updatePlayerInRoom(roomId, userId, {
                    answer: userAnswer,
                    winner: false,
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
                const result = this.isComputerBattle
                    ? await FB.getRoomData(roomId)
                    : await FS.getRoomDocument(roomId);
                if (!result.exists) return;
                roomData = result.data;
            }
            if (roomData.questionTransition !== true) return;
            if (roomData.currentQuestion == null) return;

            // Host authority check: only the host can advance questions (Req 7.4)
            const userId = this.userId || await FB.getCurrentUserId();
            if (roomData.hostId !== userId) {
                console.warn("[moveToNextQuestion] Non-host attempted question advancement");
                return;
            }

            this.clearQuestionTimeout(roomId);

            // If we're on the last question (index 24, 0-based), trigger endBattle (Req 7.3)
            if (roomData.currentQuestion >= FIXED_NUMBER_OF_QUESTIONS - 1) {
                await this.endBattle(roomId);
                return;
            }

            const nextIndex = roomData.currentQuestion + 1;

            // Use passed battleQuestions, fall back to room.questions for backward compat
            let questionsArray = battleQuestions;
            if (!questionsArray || questionsArray.length === 0) {
                questionsArray = Array.isArray(roomData.questions)
                    ? roomData.questions
                    : Object.values(roomData.questions || {});
            }

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
                // For bot battles, questions are stored in RTDB room.questions — no Firestore fetch
                const hasMoreQuestions =
                    nextIndex < FIXED_NUMBER_OF_QUESTIONS && questionsArray && nextIndex < questionsArray.length;

                if (hasMoreQuestions) {
                    const nextQuestion = questionsArray[nextIndex];
                    const nextLevel = nextQuestion?.level || roomData.currentLevel;

                    // Build RTDB update with slash-notation paths
                    const updates = {
                        currentQuestion: nextIndex,
                        currentLevel: nextLevel,
                        currentWinner: null,
                        questionTransition: false,
                        nextQuestionStartTime: null,
                        questionStartedAt: FB.serverTime(),
                    };

                    // Reset all players' answer and winner using RTDB slash-notation paths
                    Object.keys(roomData.players).forEach((playerId) => {
                        updates[`players/${playerId}/answer`] = "";
                        updates[`players/${playerId}/winner`] = false;
                    });

                    await FB.updateRoom(roomId, updates);
                    this.startQuestion(roomId, nextIndex, nextQuestion);
                } else {
                    await this.endBattle(roomId);
                }
                return;
            }

            // ─── Human battle: use Firestore ───

            // If still empty, try loading from Firestore roomQuestions collection
            if (!questionsArray || questionsArray.length === 0) {
                const { questions: fsQuestions } = await FS.getRoomQuestions(roomId);
                if (fsQuestions) {
                    questionsArray = fsQuestions;
                }
            }

            const hasMoreQuestions =
                nextIndex < FIXED_NUMBER_OF_QUESTIONS && questionsArray && nextIndex < questionsArray.length;

            if (hasMoreQuestions) {
                const nextQuestion = questionsArray[nextIndex];
                const nextLevel = nextQuestion?.level || roomData.currentLevel;

                // Build single Firestore update with all field resets using dot-notation
                const updates = {
                    currentQuestion: nextIndex,
                    currentLevel: nextLevel,
                    currentWinner: null,
                    questionTransition: false,
                    nextQuestionStartTime: null,
                    questionStartedAt: Date.now(),
                };

                // Reset all players' answer and winner using Firestore dot-notation paths
                Object.keys(roomData.players).forEach((playerId) => {
                    updates[`players.${playerId}.answer`] = "";
                    updates[`players.${playerId}.winner`] = false;
                });

                // Single Firestore write containing all updates (Req 7.1)
                await FS.updateRoom(roomId, updates);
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

            // Clear computer's answered questions cache
            if (this.computerOpponent) {
                this.computerOpponent.clearAnsweredQuestions(roomId);
            }

            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
                if (!exists || !roomData?.players) {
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

                // Build RTDB updates with slash-notation
                const finalPlayerUpdates = createFinalPlayerUpdates(playerArray);

                const results = playerArray.map((player, index) => ({
                    userId: player.userId,
                    username: player.username,
                    score: player.score,
                    avatar: player.avatar,
                    finalScore: player.score,
                    isWinner: index === 0,
                    placement: index + 1,
                }));

                await FB.updateRoom(roomId, {
                    status: "finished",
                    gameEndReason: gameEndReason,
                    gameWinner: winner.userId,
                    finishedAt: FB.serverTime(),
                    results: results,
                    ...finalPlayerUpdates,
                });

                // Update RTDB user scores (skip cpu_ players handled by updateUserScore)
                const scorePromises = playerArray.map((player) =>
                    this.updateUserScore(player.userId, player.score).catch(() => { }),
                );
                await Promise.all(scorePromises);

                setTimeout(() => {
                    FB.getRoomData(roomId).then(({ data, exists }) => {
                        if (!exists || !data) return;
                        if (data.status === "playing" || data.status === "waiting") return;
                        this.cleanupRoom(roomId, "battle_completed").catch(console.error);
                    }).catch(console.error);
                }, 60000);

                return playerArray;
            }

            // ─── Human battle: use Firestore ───

            if (!exists || !roomData?.players) {
                // Only the host should update room status
                const currentUid = FB.getCurrentUser()?.uid;
                if (roomData && roomData.hostId === currentUid) {
                    await FS.updateRoom(roomId, {
                        status: "finished",
                        finishedAt: FS.firestoreServerTimestamp(),
                        gameEndReason: "noplayers",
                    });
                }
                return;
            }

            // Calculate final scores and determine placements using existing helpers
            const playerArray = calculatePlayerScores(roomData.players);
            const winner = playerArray[0];
            const gameEndReason = roomData.gameEndReason || "questionscompleted";

            const currentUserId = await FB.getCurrentUserId();
            const isHost = roomData.hostId === currentUserId;

            if (isHost) {
                // Build results array in the format consumed by results screen:
                // [{ userId, username, score, avatar, finalScore, isWinner, placement }]
                const results = playerArray.map((player, index) => ({
                    userId: player.userId,
                    username: player.username,
                    score: player.score,
                    avatar: player.avatar,
                    finalScore: player.score,
                    isWinner: index === 0,
                    placement: index + 1,
                }));

                // Build room-level updates for Firestore batch
                const roomUpdates = {
                    status: "finished",
                    gameEndReason: gameEndReason,
                    gameWinner: winner.userId,
                    finishedAt: FS.firestoreServerTimestamp(),
                    results: results,
                };

                // Build per-player updates for Firestore batch (finalScore, isWinner, placement)
                const playerUpdates = {};
                playerArray.forEach((player, index) => {
                    playerUpdates[player.userId] = {
                        finalScore: player.score,
                        isWinner: index === 0,
                        placement: index + 1,
                    };
                });

                // Atomic Firestore write: room status + results + per-player final scores
                await FS.batchEndBattle(roomId, roomUpdates, playerUpdates);

                // AFTER Firestore updates succeed, update RTDB user scores (unchanged)
                const scorePromises = playerArray.map((player) =>
                    this.updateUserScore(player.userId, player.score).catch(() => { }),
                );
                await Promise.all(scorePromises);

                // Delete matchmaking entry if this was a matchmaking room
                if (roomData.matchmakingRoom) {
                    FS.deleteMatchmakingEntry(roomId).catch(() => { });
                }

                setTimeout(() => {
                    // Skip delete if the room was restarted as a rematch before this timer fired.
                    FS.getRoomDocument(roomId).then(({ data, exists }) => {
                        if (!exists || !data) return; // already gone
                        if (data.status === "playing" || data.status === "waiting") return; // rematch started
                        this.cleanupRoomComplete(roomId, "battle_completed").catch(console.error);
                    }).catch(console.error);
                }, 60000); // Extended to 60s to give players time to rematch
            } else {
                // Non-host: only update RTDB user scores, skip room-level writes
                const scorePromises = playerArray.map((player) =>
                    this.updateUserScore(player.userId, player.score).catch(() => { }),
                );
                await Promise.all(scorePromises);
            }

            return playerArray;
        } catch (error) {
            console.error("endBattle Error:", error);

            // Only the host should attempt cleanup on error
            const errorUserId = FB.getCurrentUser()?.uid;
            if (errorUserId) {
                const { data: errorRoomData } = this.isComputerBattle
                    ? await FB.getRoomData(roomId).catch(() => ({ data: null }))
                    : await FS.getRoomDocument(roomId).catch(() => ({ data: null }));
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
            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
            if (!exists || !roomData || roomData.questionTransition) return roomData?.nextQuestionStartTime || null;

            const now = Date.now();
            const nextQuestionStartTime = now + duration;

            if (this.isComputerBattle) {
                await FB.updateRoom(roomId, {
                    questionTransition: true,
                    nextQuestionStartTime,
                });
            } else {
                await FS.updateRoom(roomId, {
                    questionTransition: true,
                    nextQuestionStartTime,
                });
            }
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

            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
            if (!exists || !roomData?.players?.[userId]) {
                throw new Error("Player not found in room");
            }

            const currentReadyStatus = roomData.players[userId].ready || false;
            const newReadyStatus = !currentReadyStatus;

            if (this.isComputerBattle) {
                await FB.updatePlayer(roomId, userId, {
                    ready: newReadyStatus,
                });
            } else {
                await FS.updatePlayerInRoom(roomId, userId, {
                    ready: newReadyStatus,
                });
            }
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

            // Retrieve local/cached user info for streak and leaderboard metadata
            let userData = null;
            try {
                const cachedUserRaw = await AsyncStorage.getItem("userData");
                if (cachedUserRaw) {
                    const cached = JSON.parse(cachedUserRaw);
                    if (cached && (userId === this.userId || userId === FB.getCurrentUser()?.uid)) {
                        userData = cached;
                    }
                }
            } catch { /* fallback to UserListenerService below */ }

            if (!userData) {
                try {
                    const { default: UserListenerService } = await import("./UserListenerService");
                    userData = await UserListenerService.getInstance().getData(userId);
                } catch { /* no-op */ }
            }

            let newStreak;
            const streakResult = await updateUserStreak();
            if (streakResult && streakResult.increased) {
                newStreak = streakResult.streak;
            }

            // ATOMIC SERVER INCREMENT: 0 Firebase reads! No read-before-write race condition
            await FB.updateUserScore(userId, scoreToAdd);

            // Invalidate/refresh UserListenerService cache so memory store stays accurate
            try {
                const { default: UserListenerService } = await import("./UserListenerService");
                UserListenerService.getInstance().refresh(userId);
            } catch { /* no-op */ }

            // Keep AsyncStorage updated locally for instant UI reflection
            if (userData) {
                userData.totalPoints = (userData.totalPoints || 0) + scoreToAdd;
                AsyncStorage.setItem("userData", JSON.stringify(userData)).catch(() => {});
            }

            // Update lightweight leaderboard entry (only if we have username/fullName)
            if (userData?.username || userData?.fullName) {
                FB.updateLeaderboardEntry(userId, {
                    username: userData?.username || "Unknown",
                    fullName: userData?.fullName || "Unknown",
                    highScore: userData?.highScore || 0,
                    highScoreTime: userData?.highScoreTime || Date.now(),
                }).catch(() => {});
            }

            if (streakResult && !streakResult.alreadyPlayedToday) {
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

        // ─── Bot battle guard: use RTDB listener, bypass Firestore entirely (Req 13.5) ───
        if (this.isComputerBattle) {
            const handler = FB.listenToRoom(roomId, async (roomData) => {
                const roomIdStr = String(roomId);

                if (isRoomBlocked(roomIdStr)) {
                    this.removeRoomListener(roomId);
                    return;
                }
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
                handler: handler,
            });

            return () => {
                this.removeRoomListener(roomId);
            };
        }

        // ─── Human battle: use Firestore onSnapshot ───

        const unsubscribe = FS.subscribeToRoom(
            roomId,
            async (roomData) => {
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
            },
            (error) => {
                console.error(`[listenToRoom] onSnapshot error for room ${roomId}:`, error.message);
                // Handle permission denied by removing the listener
                if (error.code === 'permission-denied' || error.message?.includes('permission')) {
                    this.removeRoomListener(roomId);
                    callback(null);
                }
            }
        );

        this.listeners.set(roomId, {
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
                (p) => p.connected !== false,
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
            const { data: roomData, exists } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
            if (!exists || roomData.status === "finished") return;

            const userId = FB.getCurrentUser()?.uid;
            if (roomData.hostId !== userId) return;

            const playerArray = calculatePlayerScores(roomData.players);

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (this.isComputerBattle) {
                const finalPlayerUpdates = createFinalPlayerUpdates(playerArray);
                await FB.updateRoom(roomId, {
                    status: "finished",
                    results: playerArray,
                    gameEndReason: "insufficient_players",
                    finishedAt: FB.serverTime(),
                    gameWinner: playerArray[0]?.userId || null,
                    ...finalPlayerUpdates,
                });
                return;
            }

            // ─── Human battle: use Firestore ───

            // Build per-player updates for Firestore batch
            const playerUpdates = {};
            playerArray.forEach((player, index) => {
                playerUpdates[player.userId] = {
                    finalScore: player.score,
                    isWinner: index === 0,
                    placement: index + 1,
                };
            });

            // Use Firestore batchEndBattle for atomic update (Req 10.3)
            await FS.batchEndBattle(
                roomId,
                {
                    status: "finished",
                    results: playerArray,
                    gameEndReason: "insufficient_players",
                    finishedAt: FS.firestoreServerTimestamp(),
                    gameWinner: playerArray[0]?.userId || null,
                },
                playerUpdates
            );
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
            const roomsToClean = new Set(this.activeRooms);
            if (this.currentRoomId) roomsToClean.add(this.currentRoomId);

            this.listeners.clear();
            this.activeRooms.clear();

            const cleanupPromises = [];

            // Directly remove player from known active rooms and clean up the userRooms node
            // WITHOUT performing a full safeGet() download of userRooms (saves unnecessary read egress)
            const roomCleanupPromises = [];
            for (const roomId of roomsToClean) {
                roomCleanupPromises.push(
                    FB.removePlayer(roomId, user.uid).catch(() => { })
                );
            }
            roomCleanupPromises.push(
                FB.safeRemove(FB.getUserRoomsRef(user.uid)).catch(() => { })
            );
            const userRoomsPromise = Promise.all(roomCleanupPromises);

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

            // Capture bot battle state before cleanup resets it
            const wasComputerBattle = this.isComputerBattle;

            // Clean up computer opponent for this room
            this.cleanupComputerOpponent(roomId);

            // Clear all tracking maps
            this.computerScheduledQuestions.delete(roomId);
            this.questionStartTimes.delete(roomId);

            // ─── Bot battle guard: use RTDB only, bypass Firestore entirely (Req 13.5) ───
            if (wasComputerBattle) {
                const userId = FB.getCurrentUser()?.uid;
                if (userId) {
                    await FB.deleteRoom(roomId).catch(() => { });
                    FB.safeRemove(FB.getUserRoomsRef(userId, roomId)).catch(() => { });
                }
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            // Defensive host check: only the host should perform Firestore delete operations
            const userId = FB.getCurrentUser()?.uid;
            const { data: roomData } = await FS.getRoomDocument(roomId);
            
            // If room is already gone, still clean up roomQuestions (any authenticated user can do this)
            if (!roomData) {
                await FS.deleteRoomQuestions(roomId).catch((err) =>
                    console.warn("[cleanupRoom] deleteRoomQuestions failed:", err.message)
                );
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }
            
            if (userId !== roomData.hostId) {
                // Non-host: perform only local cleanup, skip Firestore operations
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            // Use Promise.allSettled so individual failures don't block overall cleanup
            const cleanupPromises = [
                FS.deleteRoomDocument(roomId),
                FS.deleteRoomQuestions(roomId),
            ];

            // Delete matchmaking entry if this was a matchmaking room
            if (roomData.matchmakingRoom) {
                cleanupPromises.push(FS.deleteMatchmakingEntry(roomId));
            }

            // Clean up RTDB userRooms entries for all players
            const playerIds = Object.keys(roomData.players || {});
            playerIds.forEach((playerId) => {
                cleanupPromises.push(
                    FB.safeRemove(FB.getUserRoomsRef(playerId, roomId))
                );
            });

            const results = await Promise.allSettled(cleanupPromises);

            // Log individual failures but consider the room cleaned up regardless
            results.forEach((result, index) => {
                if (result.status === "rejected") {
                    console.warn(`[cleanupRoom] Cleanup operation ${index} failed:`, result.reason?.message || result.reason);
                }
            });

            this.removeRoomListener(roomId);
            this.activeRooms.delete(roomId);


        } catch (error) {
            console.error("[cleanupRoom] Error:", error);
        }
    }

    async cleanupRoomComplete(roomId, reason = "battle_ended") {
        try {
            const { data: roomData, exists } = await FS.getRoomDocument(roomId);

            if (!exists || !roomData) {
                // Room already deleted — still clean up roomQuestions if they exist
                await FS.deleteRoomQuestions(roomId).catch((err) =>
                    console.warn("[cleanupRoomComplete] deleteRoomQuestions failed:", err.message)
                );
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            // Defensive host check: only the host should perform Firestore cleanup
            const userId = FB.getCurrentUser()?.uid;
            if (userId !== roomData.hostId) {
                // Non-host: perform only local cleanup, skip Firestore call
                this.removeRoomListener(roomId);
                this.activeRooms.delete(roomId);
                return;
            }

            // Build cleanup promise array for Promise.allSettled
            const cleanupPromises = [
                FS.deleteRoomDocument(roomId),
                FS.deleteRoomQuestions(roomId),
            ];

            // Delete matchmaking entry if this was a matchmaking room
            if (roomData.matchmakingRoom) {
                cleanupPromises.push(FS.deleteMatchmakingEntry(roomId));
            }

            // Clean up RTDB userRooms entries for all players
            const playerIds = roomData.players ? Object.keys(roomData.players) : [];
            playerIds.forEach((playerId) => {
                cleanupPromises.push(
                    FB.safeRemove(FB.getUserRoomsRef(playerId, roomId))
                );
            });

            const results = await Promise.allSettled(cleanupPromises);

            // Log individual failures but consider the room cleaned up regardless
            results.forEach((result, index) => {
                if (result.status === "rejected") {
                    console.warn(`[cleanupRoomComplete] Cleanup operation ${index} failed:`, result.reason?.message || result.reason);
                }
            });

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
                // Mark player as disconnected in Firestore (Req 10.3, 10.4)
                await FS.updatePlayerInRoom(roomId, userId, {
                    connected: false,
                });
                return;
            }

            // Reconnecting — check if we need to take over as host (45s host timeout - Req 10.4)
            const { data: roomData } = this.isComputerBattle
                ? await FB.getRoomData(roomId)
                : await FS.getRoomDocument(roomId);
            if (
                roomData &&
                roomData.status === "waiting" &&
                connected === true &&
                roomData.hostId !== userId &&
                roomData.players?.[roomData.hostId]?.connected === false
            ) {
                await FS.updateRoom(roomId, {
                    hostId: userId,
                    [`players.${userId}.isHost`]: true,
                });
            }

            // Reconnect player via Firestore
            await FS.updatePlayerInRoom(roomId, userId, {
                connected: true,
            });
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
                const { data: roomData, exists } = this.isComputerBattle
                    ? await FB.getRoomData(roomId)
                    : await FS.getRoomDocument(roomId);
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

    /**
     * Clean up all active listeners, timeouts, and state.
     */
    cleanup() {
        if (this.questionTimeouts) {
            this.questionTimeouts.forEach((timeout) => clearTimeout(timeout));
            this.questionTimeouts.clear();
        }
        if (this.computerScheduledQuestions) this.computerScheduledQuestions.clear();
        if (this.questionStartTimes) this.questionStartTimes.clear();
        if (this.activeRooms) this.activeRooms.clear();
        if (this.listeners) this.listeners.clear();
    }
}

export const battleManager = new BattleManager();
export { isRoomBlocked, addBlockedRoom, getBlockedRooms, invalidateBlockedRoomsCache };
export { generateFallbackQuestions, processQuizData, collectQuestionsFromLevels, shuffleArray };
