/**
 * firestoreService.ts
 *
 * Firestore service module providing all Firestore operations for human-vs-human
 * battle rooms. This module is separate from firebaseService.js which handles
 * RTDB operations (users, quizzes, leaderboard, presence).
 *
 * Collections:
 * - rooms: Battle room documents with player state and game progression
 * - roomQuestions: Question sets for active battles (keyed by roomId)
 * - matchmaking: Available rooms for random match finding
 */

import {
  getFirestore,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  deleteField,
  writeBatch,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  limit,
  Timestamp,
} from 'firebase/firestore';
import { app } from '../firebase/firebaseConfig';

// ─── Firestore Instance ───────────────────────────────────────────────────────
const db = getFirestore(app);

// ─── Data Model Types ─────────────────────────────────────────────────────────

/** Player state within a room's players map */
export interface PlayerData {
  name: string;
  username: string;
  avatar: number;
  userId: string;
  isHost: boolean;
  connected: boolean;
  ready: boolean;
  score: number;
  answer: string;
  winner: boolean;
  consecutiveCorrect: number;
  finalScore?: number;
  isWinner?: boolean;
  placement?: number;
  battleStarted?: boolean;
  inBattle?: boolean;
  onResultsScreen?: boolean;
  joinedAt?: Timestamp;
}

/** Final results entry for each player at battle end */
export interface PlayerResult {
  userId: string;
  username: string;
  score: number;
  avatar: number;
  finalScore: number;
  isWinner: boolean;
  placement: number;
}

/** A single question in the battle question set */
export interface Question {
  question: string;
  correctAnswer: string;
  timeLimit: number;
  points: number;
  explanation?: string;
  level: number;
  signature?: string;
}

/** Room document stored in the rooms collection */
export interface RoomDocument {
  // Identity
  code: string;
  roomName: string;
  hostId: string;

  // State
  status: 'waiting' | 'playing' | 'finished';
  maxPlayers: number;
  originalPlayerCount: number;

  // Game progression
  currentQuestion: number | null;
  totalQuestions: number;
  questionTimeLimit: number;
  currentLevel: number;
  gameStartedAt: Timestamp | null;
  questionStartedAt: Timestamp | null;
  questionTransition: boolean;
  nextQuestionStartTime: number | null;
  currentWinner: string | null;

  // End state
  gameEndReason: string | null;
  gameWinner: string | null;
  finishedAt: Timestamp | null;
  results: PlayerResult[] | null;

  // Players map
  players: Record<string, PlayerData>;

  // Metadata
  createdAt: Timestamp;
  lastActivity: Timestamp;

  // Matchmaking flags
  matchmakingRoom?: boolean;
  isRematchRoom?: boolean;
  previousRoomId?: string;
  rematchRoomId?: string;
}

/** Questions document stored in the roomQuestions collection */
export interface RoomQuestionsDocument {
  questions: Question[];
  createdAt: Timestamp;
  hostId: string;
}

/** Matchmaking document stored in the matchmaking collection */
export interface MatchmakingDocument {
  roomId: string;
  hostId: string;
  status: 'waiting';
  playerCount: number;
  maxPlayers: number;
  createdAt: Timestamp;
  lastActivity: Timestamp;
}

/** Parameters for creating a new room document */
export interface CreateRoomParams {
  code: string;
  hostId: string;
  roomName: string;
  maxPlayers: number;
  players: Record<string, PlayerData>;
}

// ─── Collection References ────────────────────────────────────────────────────
export const roomsCollection = collection(db, 'rooms');
export const roomQuestionsCollection = collection(db, 'roomQuestions');
export const matchmakingCollection = collection(db, 'matchmaking');

// ─── Room Code Generation ─────────────────────────────────────────────────────

const ROOM_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ROOM_CODE_LENGTH = 5;
const MAX_CODE_GENERATION_ATTEMPTS = 10;

/**
 * Generates a random 5-character room code from A-Z and 0-9.
 */
const generateRoomCode = (): string => {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const randomIndex = Math.floor(Math.random() * ROOM_CODE_CHARS.length);
    code += ROOM_CODE_CHARS[randomIndex];
  }
  return code;
};

/**
 * Generates a unique room code by checking Firestore for collisions.
 * Retries up to 10 times before throwing an error.
 */
export const generateUniqueRoomCode = async (): Promise<string> => {
  for (let attempt = 0; attempt < MAX_CODE_GENERATION_ATTEMPTS; attempt++) {
    const code = generateRoomCode();

    // Query Firestore to check if this code is already in use
    const q = query(roomsCollection, where('code', '==', code), limit(1));
    const snapshot = await getDocs(q);

    if (snapshot.empty) {
      return code;
    }
  }

  throw new Error(
    `Failed to generate a unique room code after ${MAX_CODE_GENERATION_ATTEMPTS} attempts`
  );
};

// ─── Room Creation ────────────────────────────────────────────────────────────

/**
 * Creates a room document in Firestore with server timestamps and default fields.
 * Returns a result object for error handling.
 */
export const createRoomDocument = async (
  roomId: string,
  data: CreateRoomParams
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);

    await setDoc(roomRef, {
      // Identity
      code: data.code,
      roomName: data.roomName,
      hostId: data.hostId,

      // State
      status: 'waiting',
      maxPlayers: data.maxPlayers,
      originalPlayerCount: Object.keys(data.players).length,

      // Game progression
      currentQuestion: null,
      totalQuestions: 25,
      questionTimeLimit: 15,
      currentLevel: 1,
      gameStartedAt: null,
      questionStartedAt: null,
      questionTransition: false,
      nextQuestionStartTime: null,
      currentWinner: null,

      // End state
      gameEndReason: null,
      gameWinner: null,
      finishedAt: null,
      results: null,

      // Players map
      players: data.players,

      // Metadata
      createdAt: serverTimestamp(),
      lastActivity: serverTimestamp(),
    });

    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

// ─── Room Update, Delete, and Batch Operations ───────────────────────────────

/**
 * Partially updates fields on a room document.
 * Uses updateDoc to modify only the specified fields.
 */
export const updateRoom = async (
  roomId: string,
  updates: Partial<RoomDocument>
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);
    await updateDoc(roomRef, { ...updates, lastActivity: serverTimestamp() });
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

/**
 * Deletes a room document from the rooms collection.
 */
export const deleteRoomDocument = async (
  roomId: string
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);
    await deleteDoc(roomRef);
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

/**
 * Uses a Firestore writeBatch to atomically update room-level fields and
 * per-player fields at the end of a battle. This ensures results, status,
 * and player final scores are all committed together.
 *
 * Player updates use dot-notation (e.g., `players.{userId}.finalScore`)
 * to update individual player fields without overwriting the entire players map.
 */
export const batchEndBattle = async (
  roomId: string,
  roomUpdates: Partial<RoomDocument>,
  playerUpdates: Record<string, Partial<PlayerData>>
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const batch = writeBatch(db);
    const roomRef = doc(db, 'rooms', roomId);

    // 1. Apply room-level updates (status, gameEndReason, results, etc.)
    const roomFields: Record<string, any> = {
      ...roomUpdates,
      lastActivity: serverTimestamp(),
    };
    batch.update(roomRef, roomFields);

    // 2. Apply per-player updates using dot-notation paths
    const playerFields: Record<string, any> = {};
    for (const [userId, updates] of Object.entries(playerUpdates)) {
      for (const [field, value] of Object.entries(updates)) {
        playerFields[`players.${userId}.${field}`] = value;
      }
    }

    if (Object.keys(playerFields).length > 0) {
      batch.update(roomRef, playerFields);
    }

    // Commit all updates atomically
    await batch.commit();
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

// ─── Room Lookup and Player Management ────────────────────────────────────────

/**
 * Reads a room document by its ID.
 * Returns the room data and existence flag, matching the pattern used by FB.getRoomData.
 */
export const getRoomDocument = async (
  roomId: string
): Promise<{ data: RoomDocument | null; exists: boolean }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);
    const snapshot = await getDoc(roomRef);

    if (!snapshot.exists()) {
      return { data: null, exists: false };
    }

    return { data: snapshot.data() as RoomDocument, exists: true };
  } catch (error) {
    return { data: null, exists: false };
  }
};

/**
 * Queries rooms collection for a room with the given code (case-insensitive).
 * Normalizes the code to uppercase before querying.
 * Returns the room document data and ID, or null if not found.
 */
export const getRoomByCode = async (
  code: string
): Promise<{ roomId: string; data: RoomDocument } | null> => {
  try {
    const normalizedCode = code.toUpperCase();
    const q = query(roomsCollection, where('code', '==', normalizedCode), limit(1));
    const snapshot = await getDocs(q);

    if (snapshot.empty) {
      return null;
    }

    const docSnap = snapshot.docs[0];
    return {
      roomId: docSnap.id,
      data: docSnap.data() as RoomDocument,
    };
  } catch (error) {
    return null;
  }
};

/**
 * Atomically adds a player to a room's players map.
 * Uses dot notation to set `players.{playerId}` without overwriting other players.
 */
export const addPlayerToRoom = async (
  roomId: string,
  playerId: string,
  playerData: PlayerData
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);
    await updateDoc(roomRef, {
      [`players.${playerId}`]: playerData,
      lastActivity: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

/**
 * Removes a player from a room's players map using deleteField().
 */
export const removePlayerFromRoom = async (
  roomId: string,
  playerId: string
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);
    await updateDoc(roomRef, {
      [`players.${playerId}`]: deleteField(),
      lastActivity: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

/**
 * Updates specific fields for a player in the room's players map.
 * Uses dot notation (players.{playerId}.{field}) to update individual fields
 * without overwriting the entire player object.
 */
export const updatePlayerInRoom = async (
  roomId: string,
  playerId: string,
  updates: Partial<PlayerData>
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const roomRef = doc(db, 'rooms', roomId);

    // Convert updates to dot-notation paths: players.{playerId}.{fieldName}
    const dotNotationUpdates: Record<string, any> = {};
    for (const [field, value] of Object.entries(updates)) {
      dotNotationUpdates[`players.${playerId}.${field}`] = value;
    }
    dotNotationUpdates['lastActivity'] = serverTimestamp();

    await updateDoc(roomRef, dotNotationUpdates);
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

// ─── Room Questions Operations ────────────────────────────────────────────────

/**
 * Creates or overwrites the roomQuestions/{roomId} document with the provided
 * questions array, a server-generated createdAt timestamp, and the hostId
 * (used for security rule validation).
 */
export const setRoomQuestions = async (
  roomId: string,
  questions: Question[],
  hostId: string
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const questionsRef = doc(db, 'roomQuestions', roomId);
    await setDoc(questionsRef, {
      questions,
      createdAt: serverTimestamp(),
      hostId,
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

/**
 * Reads the roomQuestions/{roomId} document and returns the questions array.
 * Returns null if the document does not exist.
 */
export const getRoomQuestions = async (
  roomId: string
): Promise<{ questions: Question[] | null; error?: Error }> => {
  try {
    const questionsRef = doc(db, 'roomQuestions', roomId);
    const snapshot = await getDoc(questionsRef);

    if (!snapshot.exists()) {
      return { questions: null };
    }

    const data = snapshot.data() as RoomQuestionsDocument;
    return { questions: data.questions };
  } catch (error) {
    return { questions: null, error: error as Error };
  }
};

/**
 * Deletes the roomQuestions/{roomId} document.
 * Used during room cleanup after a battle ends.
 */
export const deleteRoomQuestions = async (
  roomId: string
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const questionsRef = doc(db, 'roomQuestions', roomId);
    await deleteDoc(questionsRef);
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

// ─── Matchmaking Operations ───────────────────────────────────────────────────

/**
 * Creates a matchmaking entry document in the matchmaking collection.
 * Used when a player hosts a room for random matchmaking.
 * The document is keyed by roomId for easy lookup and deletion.
 */
export const createMatchmakingEntry = async (
  roomId: string,
  data: MatchmakingDocument
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const matchmakingRef = doc(db, 'matchmaking', roomId);
    await setDoc(matchmakingRef, {
      roomId: data.roomId,
      hostId: data.hostId,
      status: data.status,
      playerCount: data.playerCount,
      maxPlayers: data.maxPlayers,
      createdAt: serverTimestamp(),
      lastActivity: serverTimestamp(),
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

/**
 * Finds an available matchmaking entry for a player to join.
 * Queries matchmaking docs where status is "waiting", then filters client-side
 * to exclude rooms hosted by the requesting user (can't match with yourself).
 *
 * Note: Firestore doesn't support != queries well, so we query all "waiting"
 * entries and filter out the excludeUserId client-side.
 */
export const findAvailableMatch = async (
  excludeUserId: string
): Promise<{ roomId: string; data: MatchmakingDocument } | null> => {
  try {
    // Limit to 10 waiting rooms to prevent downloading the entire collection
    // and drastically reduce unnecessary Firestore reads
    const q = query(
      matchmakingCollection,
      where('status', '==', 'waiting'),
      limit(10)
    );
    const snapshot = await getDocs(q);

    if (snapshot.empty) {
      return null;
    }

    const now = Date.now();
    const STALE_THRESHOLD_MS = 120 * 1000; // 2 minutes

    // Filter client-side: exclude rooms hosted by the requesting user,
    // rooms that are already full, or stale/abandoned entries
    for (const docSnap of snapshot.docs) {
      const matchData = docSnap.data() as MatchmakingDocument;

      // Skip rooms hosted by the requesting user
      if (matchData.hostId === excludeUserId) {
        continue;
      }

      // Skip rooms that are already full
      if (matchData.playerCount >= matchData.maxPlayers) {
        continue;
      }

      // Skip and asynchronously clean up stale rooms (inactive for > 2 mins)
      if (matchData.lastActivity && typeof matchData.lastActivity.toMillis === 'function') {
        const lastActTime = matchData.lastActivity.toMillis();
        if (now - lastActTime > STALE_THRESHOLD_MS) {
          deleteDoc(docSnap.ref).catch(() => {});
          continue;
        }
      }

      return {
        roomId: docSnap.id,
        data: matchData,
      };
    }

    // No suitable match found
    return null;
  } catch (error) {
    return null;
  }
};

/**
 * Deletes a matchmaking entry document.
 * Called when a room transitions from "waiting" to "playing" (battle starts),
 * or when a room is cleaned up/cancelled.
 */
export const deleteMatchmakingEntry = async (
  roomId: string
): Promise<{ success: boolean; error?: Error }> => {
  try {
    const matchmakingRef = doc(db, 'matchmaking', roomId);
    await deleteDoc(matchmakingRef);
    return { success: true };
  } catch (error) {
    return { success: false, error: error as Error };
  }
};

// ─── Real-Time Listeners ──────────────────────────────────────────────────────

/** Callback type for room document updates */
export type RoomUpdateCallback = (data: RoomDocument | null) => void;

/** Callback type for listener errors */
export type ErrorCallback = (error: Error) => void;

/**
 * Subscribes to real-time updates on a room document using Firestore onSnapshot.
 * Delivers the full document data on each snapshot (Firestore handles delta delivery
 * at the network layer — the callback receives the full current state).
 *
 * Returns an unsubscribe function that the caller should invoke to stop listening
 * (e.g., when leaving the room or unmounting a component).
 */
export const subscribeToRoom = (
  roomId: string,
  onUpdate: RoomUpdateCallback,
  onError?: ErrorCallback
): (() => void) => {
  const roomRef = doc(db, 'rooms', roomId);
  const unsubscribe = onSnapshot(
    roomRef,
    (snapshot) => {
      if (snapshot.exists()) {
        onUpdate(snapshot.data() as RoomDocument);
      } else {
        onUpdate(null);
      }
    },
    (error) => {
      if (onError) {
        onError(error);
      }
    }
  );
  return unsubscribe;
};

// ─── Utility ──────────────────────────────────────────────────────────────────

/**
 * Generates a new unique document ID for the rooms collection.
 * Uses Firestore's auto-ID generation (equivalent to RTDB's push key).
 */
export const generateRoomId = (): string => {
  return doc(roomsCollection).id;
};

// ─── Exports ──────────────────────────────────────────────────────────────────
export const firestoreServerTimestamp = () => serverTimestamp();
export { db };
