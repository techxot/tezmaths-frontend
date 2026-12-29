/** Content API Client: fetches cached static content from backend REST API with client-side memory caching. */

import { auth } from "../firebase/firebaseConfig";
import { API_URL } from "./apiConfig";
import type { Difficulty } from "./practiceDifficulty";

async function getAuthHeaders(): Promise<Record<string, string>> {
  const idToken = await auth.currentUser?.getIdToken();
  return {
    "Authorization": `Bearer ${idToken}`,
    "Content-Type": "application/json",
  };
}

// ─── In-memory cache & request deduplication ──────────────────────────────────
const memoryCache = new Map<string, { data: any; timestamp: number }>();
const inFlightRequests = new Map<string, Promise<any>>();
const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes client cache

async function fetchContent<T>(endpoint: string, checkServer = false): Promise<T | null> {
  // 1. Check in-memory cache
  const cached = memoryCache.get(endpoint);
  if (cached && Date.now() - cached.timestamp < CLIENT_CACHE_TTL_MS) {
    return cached.data as T;
  }

  // 2. Request deduplication: if identical request is in flight, reuse the promise
  if (inFlightRequests.has(endpoint)) {
    return (await inFlightRequests.get(endpoint)) as T | null;
  }

  const promise = (async () => {
    try {
      const headers = await getAuthHeaders();
      // Skips Android's 1-hour HTTP cache; unchanged content still comes back as an empty 304.
      if (checkServer) headers["Cache-Control"] = "max-age=0";
      const response = await fetch(`${API_URL}/api/content/${endpoint}`, { headers });
      if (!response.ok) return null;
      const data = await response.json();
      memoryCache.set(endpoint, { data, timestamp: Date.now() });
      return data;
    } catch {
      return null;
    } finally {
      inFlightRequests.delete(endpoint);
    }
  })();

  inFlightRequests.set(endpoint, promise);
  return (await promise) as T | null;
}

export const contentApi = {
  async getPracticeTopics(): Promise<any> {
    const result = await fetchContent<{ practiceTopics: any }>("practice-topics");
    return result?.practiceTopics ?? null;
  },

  /** Pass `difficulty` to download only that part of the topic and save Railway egress. */
  async getPracticeQuestions(topicId: string, difficulty?: Difficulty): Promise<any> {
    const endpoint = difficulty
      ? `practice-questions/${topicId}?difficulty=${encodeURIComponent(difficulty)}`
      : `practice-questions/${topicId}`;
    const result = await fetchContent<{ practiceQuestions: any }>(endpoint, true);
    return result?.practiceQuestions ?? null;
  },

  async getQuizLevels(): Promise<any> {
    const result = await fetchContent<{ quizLevels: any }>("quiz-levels");
    return result?.quizLevels ?? null;
  },

  async getVideos(): Promise<any> {
    const result = await fetchContent<{ videos: any }>("videos");
    return result?.videos ?? null;
  },

  async getStudyWall(): Promise<any> {
    const result = await fetchContent<{ studyWall: any }>("study-wall");
    return result?.studyWall ?? null;
  },

  async getStudyTopics(): Promise<any> {
    const result = await fetchContent<{ studyTopics: any }>("study-topics");
    return result?.studyTopics ?? null;
  },

  async getStudyContent(topicId: string): Promise<any> {
    const result = await fetchContent<{ studyContent: any }>(`study-content/${topicId}`);
    return result?.studyContent ?? null;
  },

  async getAppConfig(): Promise<any> {
    const result = await fetchContent<{ appConfig: any }>("app-config");
    return result?.appConfig ?? null;
  },

  /** Admin: invalidate a specific cache */
  async invalidate(cacheKey: string, topicId?: string): Promise<boolean> {
    try {
      if (topicId) {
        memoryCache.delete(`${cacheKey}/${topicId}`);
        // Practice questions are cached per endpoint, with an optional ?difficulty= part.
        const endpoint = `practice-questions/${topicId}`;
        for (const key of Array.from(memoryCache.keys())) {
          if (key === endpoint || key.startsWith(`${endpoint}?`)) memoryCache.delete(key);
        }
      } else {
        memoryCache.delete(cacheKey);
      }
      const headers = await getAuthHeaders();
      const url = topicId
        ? `${API_URL}/api/content/invalidate/${cacheKey}?topicId=${topicId}`
        : `${API_URL}/api/content/invalidate/${cacheKey}`;
      const response = await fetch(url, { method: "POST", headers });
      return response.ok;
    } catch {
      return false;
    }
  },

  /** Admin: invalidate all caches */
  async invalidateAll(): Promise<boolean> {
    try {
      memoryCache.clear();
      const headers = await getAuthHeaders();
      const response = await fetch(`${API_URL}/api/content/invalidate-all`, { method: "POST", headers });
      return response.ok;
    } catch {
      return false;
    }
  },
};
