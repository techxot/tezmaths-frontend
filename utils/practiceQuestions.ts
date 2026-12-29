// Loads the admin's Practice questions and keeps them on the phone to save Railway and Firebase usage.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { contentApi } from "./contentApi";
import { DataManager } from "./DataManager";
import { DIFFICULTIES, Difficulty } from "./practiceDifficulty";

export interface PlayableQuestion {
  id: string;
  question: string;
  answer: number;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_PREFIX = "practiceQ-v2-";

const getPoolKey = (topicId: string, difficulty: Difficulty) => `${topicId}-${difficulty}`;
const getStorageKeys = (poolKey: string) => [`${CACHE_PREFIX}${poolKey}`, `${CACHE_PREFIX}${poolKey}-time`];

/** Turns the server's `{ id: { question, answer } }` into a list, without rows that cannot be played. */
export const toPlayableQuestions = (data: unknown): PlayableQuestion[] => {
  if (!data || typeof data !== "object") return [];
  return Object.entries(data)
    .map(([id, row]) => ({
      id,
      question: String(row?.question ?? "").trim(),
      answer: String(row?.answer ?? "").trim() === "" ? NaN : Number(row.answer),
    }))
    .filter((q) => q.question !== "" && Number.isFinite(q.answer));
};

const readCachedQuestions = async (poolKey: string): Promise<PlayableQuestion[] | null> => {
  const inMemory = DataManager.getPracticeQuestions(poolKey);
  if (inMemory && inMemory.length > 0) return inMemory;
  try {
    const [saved, savedAt] = await Promise.all(getStorageKeys(poolKey).map((key) => AsyncStorage.getItem(key)));
    if (!saved || !savedAt || Date.now() - Number(savedAt) >= CACHE_TTL_MS) return null;
    const questions: unknown = JSON.parse(saved);
    // An empty list is ignored, so a new upload shows up without waiting 24 hours.
    if (!Array.isArray(questions) || questions.length === 0) return null;
    DataManager.setPracticeQuestions(poolKey, questions);
    return questions;
  } catch (error) {
    console.warn("Could not read the saved practice questions:", error);
    return null;
  }
};

/** Returns an empty list when the admin has not uploaded any, and null when the server could not be reached. */
export const loadPracticeQuestions = async (
  topicId: string,
  difficulty: Difficulty,
): Promise<PlayableQuestion[] | null> => {
  const poolKey = getPoolKey(topicId, difficulty);
  const cached = await readCachedQuestions(poolKey);
  if (cached) return cached;

  const data = await contentApi.getPracticeQuestions(topicId, difficulty);
  if (data === null) return null;

  const questions = toPlayableQuestions(data[difficulty]);
  if (questions.length > 0) {
    DataManager.setPracticeQuestions(poolKey, questions);
    const [questionsKey, timeKey] = getStorageKeys(poolKey);
    AsyncStorage.multiSet([
      [questionsKey, JSON.stringify(questions)],
      [timeKey, Date.now().toString()],
    ]).catch((error) => console.warn("Could not save the practice questions on this phone:", error));
  }
  return questions;
};

/** Lets the admin see an upload or a delete on their own phone right away. */
export const clearCachedQuestions = async (topicId: string): Promise<void> => {
  const poolKeys = DIFFICULTIES.map((d) => getPoolKey(topicId, d.key));
  poolKeys.forEach((key) => DataManager.clearPracticeQuestions(key));
  try {
    await AsyncStorage.multiRemove(poolKeys.flatMap(getStorageKeys));
  } catch (error) {
    console.warn("Could not clear the saved practice questions on this phone:", error);
  }
};
