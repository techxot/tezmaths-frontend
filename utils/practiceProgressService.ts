// Loads and saves a player's Practice stats per topic (Firebase: users/{uid}/progress/practiceProgress/{topic}).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ref, update } from "firebase/database";
import { database } from "../firebase/firebaseConfig";
import * as FB from "./firebaseService";

export interface PracticeStats {
  bestScore: number;
  bestQuestionsAttempted: number;
  totalQuestionsAttempted: number;
}

export interface PracticeSession {
  score: number;
  questionsAttempted: number;
  correctAnswers: number;
  timeSpent: number;
}

export interface SavedPracticeSession {
  /** Null when the saved stats could not be read, so the real best is unknown. */
  stats: PracticeStats | null;
  isNewBestScore: boolean;
}

// The prefix is cleared by login and logout, so another account never sees these stats.
const statsCacheKey = (userId: string, topicId: string) => `userProgress_cache_${userId}_stats_${topicId}`;

const topicPath = (userId: string, topicKey: string) => `users/${userId}/progress/practiceProgress/${topicKey}`;

const toCount = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const toStats = (raw: Record<string, unknown> | null): PracticeStats => ({
  bestScore: toCount(raw?.bestScore),
  bestQuestionsAttempted: toCount(raw?.bestQuestionsAttempted),
  totalQuestionsAttempted: toCount(raw?.totalQuestionsAttempted),
});

/** Every key a topic is stored under: its id and the older name-based keys. */
const getTopicKeys = (topicId: string, topicName: string): string[] => {
  const name = topicName.toLowerCase().trim();
  const keys = [
    topicId.trim(),
    name,
    name.replace(/\s+/g, "_"),
    name.replace(/\s+/g, "-"),
    name.replace(/[^a-z0-9]/g, ""),
  ];
  return Array.from(new Set(keys)).filter(Boolean);
};

const readCachedStats = async (userId: string, topicId: string): Promise<PracticeStats | null> => {
  try {
    const cached = await AsyncStorage.getItem(statsCacheKey(userId, topicId));
    return cached ? toStats(JSON.parse(cached)) : null;
  } catch (error) {
    console.warn("Could not read cached practice stats:", error);
    return null;
  }
};

const cacheStats = (userId: string, topicId: string, stats: PracticeStats): Promise<void> =>
  AsyncStorage.setItem(statsCacheKey(userId, topicId), JSON.stringify(stats))
    .catch((error) => console.warn("Could not cache practice stats:", error));

/** Reads Firebase only the first time a topic is played on this phone; null means the read failed. */
export const getPracticeStats = async (userId: string, topicId: string): Promise<PracticeStats | null> => {
  const cached = await readCachedStats(userId, topicId);
  if (cached) return cached;

  const { data, success } = await FB.safeGet(ref(database, topicPath(userId, topicId.trim())), "practiceStats");
  if (!success) return null;

  const stats = toStats(data);
  await cacheStats(userId, topicId, stats);
  return stats;
};

export const mergeSession = (previous: PracticeStats, session: PracticeSession): PracticeStats => ({
  bestScore: Math.max(previous.bestScore, session.score),
  bestQuestionsAttempted: Math.max(previous.bestQuestionsAttempted, session.questionsAttempted),
  totalQuestionsAttempted: previous.totalQuestionsAttempted + session.questionsAttempted,
});

/** Saves a finished session; the bests are left untouched when the previous ones are unknown. */
export const savePracticeSession = async (
  userId: string,
  topicId: string,
  topicName: string,
  session: PracticeSession,
): Promise<SavedPracticeSession> => {
  const previous = await getPracticeStats(userId, topicId);
  const stats = previous && mergeSession(previous, session);
  if (stats) await cacheStats(userId, topicId, stats);

  const payload = {
    ...stats,
    lastScore: session.score,
    questionsAttempted: session.questionsAttempted,
    correctAnswers: session.correctAnswers,
    timeSpent: session.timeSpent,
    completedAt: Date.now(),
  };

  try {
    await Promise.all(
      getTopicKeys(topicId, topicName).map((key) => update(ref(database, topicPath(userId, key)), payload)),
    );
  } catch (error) {
    console.warn("Could not save the practice session to Firebase:", error);
  }

  return { stats, isNewBestScore: previous !== null && session.score > previous.bestScore };
};
