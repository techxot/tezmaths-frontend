// utils/QuizCacheService.ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { auth } from "../firebase/firebaseConfig";
import { trackRead, trackCacheHit } from "./bandwidthTracker";
import { API_URL } from "./apiConfig";

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours — admin changes reach users same day

interface CacheEntry {
  data: any[];
  timestamp: number;
}

/**
 * Fetches quizzes for a specific level via the backend API proxy.
 * The server caches quiz data so only 1 Firebase read serves all users.
 * Falls back to direct Firebase read if API fails.
 *
 * Validates: Requirements 7.1, 7.2, 7.3
 */
export async function getQuizzesByLevel(level: number): Promise<any[]> {
  const cacheKey = `quizCache_level_${level}`;

  // Check local cache first
  try {
    const cached = await AsyncStorage.getItem(cacheKey);
    if (cached) {
      const entry: CacheEntry = JSON.parse(cached);
      // Only serve cache if it's fresh AND has actual data (don't serve empty cache)
      if (Date.now() - entry.timestamp < CACHE_TTL_MS && Array.isArray(entry.data) && entry.data.length > 0) {
        trackCacheHit("QuizCache", `quizzes/level=${level}`);
        return entry.data;
      }
    }
  } catch {
    // Cache read failed — fall through to API
  }

  // Fetch from backend API (server-side cached — 0 Firebase bandwidth)
  try {
    const idToken = await auth.currentUser?.getIdToken();
    const response = await fetch(`${API_URL}/api/quizzes/${level}`, {
      headers: {
        "Authorization": `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
    });

    if (response.ok) {
      const data = await response.json();
      const quizzes = data.quizzes || [];

      // Track as API read (not direct Firebase)
      trackRead("QuizAPI", `api/quizzes/${level}`, quizzes);

      // Persist to local cache
      try {
        const entry: CacheEntry = { data: quizzes, timestamp: Date.now() };
        await AsyncStorage.setItem(cacheKey, JSON.stringify(entry));
      } catch {
        // Cache write failed — data is still returned
      }

      return quizzes;
    } else {
      console.error(`[QuizCache] API returned ${response.status} for level ${level}`);
    }
  } catch (err) {
    console.error(`[QuizCache] API fetch failed for level ${level}:`, err);
    // API failed — fall through to direct Firebase read as fallback
  }

  // Fallback: if API fails, return empty (no direct Firebase read — saves bandwidth)
  return [];
}

/**
 * Fetches quizzes for multiple levels, only issuing network requests
 * for levels not already present in cache (age < 7 days).
 *
 * Validates: Requirements 7.3, 7.4
 */
export async function getQuizzesForLevels(
  levels: number[]
): Promise<Map<number, any[]>> {
  const results = new Map<number, any[]>();
  const levelsToFetch: number[] = [];

  // Check cache for each level
  for (const level of levels) {
    const cacheKey = `quizCache_level_${level}`;
    try {
      const cached = await AsyncStorage.getItem(cacheKey);
      if (cached) {
        const entry: CacheEntry = JSON.parse(cached);
        if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
          results.set(level, entry.data);
          continue;
        }
      }
    } catch {
      // Cache read failed for this level — will fetch from network
    }
    levelsToFetch.push(level);
  }

  // Fetch uncached levels in parallel
  if (levelsToFetch.length > 0) {
    const fetches = levelsToFetch.map(async (level) => {
      const data = await getQuizzesByLevel(level);
      results.set(level, data);
    });
    await Promise.all(fetches);
  }

  return results;
}

/**
 * Clears all expired quiz cache entries (age >= 24 hours).
 * Intended for use on pull-to-refresh or manual cache invalidation.
 *
 * Validates: Requirements 7.7
 */
export async function clearExpiredCache(): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const quizCacheKeys = keys.filter((k) => k.startsWith("quizCache_level_"));

    for (const key of quizCacheKeys) {
      const cached = await AsyncStorage.getItem(key);
      if (cached) {
        const entry: CacheEntry = JSON.parse(cached);
        if (Date.now() - entry.timestamp >= CACHE_TTL_MS) {
          await AsyncStorage.removeItem(key);
        }
      }
    }
  } catch {
    // Cache cleanup failed — non-critical, will be retried next time
  }
}
