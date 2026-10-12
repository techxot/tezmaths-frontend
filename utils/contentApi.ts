/**
 * Content API Client — Fetches cached content from backend REST API.
 * 
 * All static content (practice topics, quiz levels, videos, etc.) is served
 * from the server's in-memory cache. Zero Firebase bandwidth per request.
 * 
 * Usage:
 *   import { contentApi } from '../utils/contentApi';
 *   const topics = await contentApi.getPracticeTopics();
 */

import { auth } from "../firebase/firebaseConfig";
import { API_URL } from "./apiConfig";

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

async function fetchContent<T>(endpoint: string): Promise<T | null> {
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

  async getPracticeQuestions(topicId: string): Promise<any> {
    const result = await fetchContent<{ practiceQuestions: any }>(`practice-questions/${topicId}`);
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
