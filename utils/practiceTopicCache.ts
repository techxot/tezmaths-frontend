// The topic list saved on the phone, so a game can read the admin's settings without a download.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { DEFAULT_MAX_QUESTIONS, Difficulty, getMaxQuestions, MaxQuestions } from "./practiceDifficulty";

export const TOPICS_CACHE_KEY = "practiceTopicsCache";
export const TOPICS_CACHE_TIME_KEY = "practiceTopicsCacheTime";

interface CachedTopic {
  id: string;
  maxQuestions?: MaxQuestions;
}

const readCachedTopics = async (): Promise<CachedTopic[]> => {
  const cached = await AsyncStorage.getItem(TOPICS_CACHE_KEY);
  const topics: unknown = cached ? JSON.parse(cached) : [];
  return Array.isArray(topics) ? topics : [];
};

/** How many questions one round shows for this topic and difficulty. */
export const getCachedMaxQuestions = async (topicId: string, difficulty: Difficulty): Promise<number> => {
  try {
    const topic = (await readCachedTopics()).find((t) => t.id === topicId);
    return getMaxQuestions(topic?.maxQuestions, difficulty);
  } catch (error) {
    console.warn("Could not read the questions per round:", error);
    return DEFAULT_MAX_QUESTIONS;
  }
};

// Lets the admin see a change on their own phone right away.
const changeCachedTopics = async (change: (topics: CachedTopic[]) => CachedTopic[]): Promise<void> => {
  try {
    const topics = await readCachedTopics();
    if (topics.length === 0) return;
    await AsyncStorage.setItem(TOPICS_CACHE_KEY, JSON.stringify(change(topics)));
  } catch (error) {
    console.warn("Could not update the topic list on this phone:", error);
  }
};

export const updateCachedMaxQuestions = (topicId: string, difficulty: Difficulty, max: number): Promise<void> =>
  changeCachedTopics((topics) =>
    topics.map((t) => (t.id === topicId ? { ...t, maxQuestions: { ...t.maxQuestions, [difficulty]: max } } : t)),
  );

export const removeCachedTopic = (topicId: string): Promise<void> =>
  changeCachedTopics((topics) => topics.filter((t) => t.id !== topicId));
