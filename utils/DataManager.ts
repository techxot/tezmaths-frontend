let _userData: Record<string, any> | null = null;
let _quizzesData: Record<string, any> | null = null;
let _leaderboardData: any[] | null = null;

// ─── Cache configuration ────────────────────────────────────────────────────
const MAX_QUIZ_CACHE_SIZE = 20; // max levels cached
const MAX_PRACTICE_CACHE_SIZE = 30; // max topic-level keys cached
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

// L1 in-memory caches — zero latency, eliminates loading spinners on revisit
// Now with LRU eviction and TTL
interface CacheEntry<T> {
  data: T;
  lastAccess: number;
}

const _quizQuestionsCache = new Map<number, CacheEntry<any[]>>();
const _quizMaxDisplayCache = new Map<number, number>(); // keyed by level — stores maxDisplay count
const _practiceQuestionsCache = new Map<string, CacheEntry<any[]>>();

/** Evict oldest entries when cache exceeds max size */
function evictLRU<K, V>(cache: Map<K, CacheEntry<V>>, maxSize: number): void {
  if (cache.size <= maxSize) return;
  // Sort entries by lastAccess ascending, delete oldest
  const entries = [...cache.entries()].sort(
    (a, b) => a[1].lastAccess - b[1].lastAccess
  );
  const toRemove = entries.slice(0, cache.size - maxSize);
  for (const [key] of toRemove) {
    cache.delete(key);
  }
}

/** Remove entries older than TTL */
function evictStale<K, V>(cache: Map<K, CacheEntry<V>>): void {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.lastAccess > CACHE_TTL_MS) {
      cache.delete(key);
    }
  }
}

export const DataManager = {
  setUserData: (data: Record<string, any>) => {
    _userData = data;
  },
  getUserData: () => _userData,

  setQuizzesData: (data: Record<string, any>) => {
    _quizzesData = data;
  },
  getQuizzesData: () => _quizzesData,

  setLeaderboardData: (data: any[]) => {
    _leaderboardData = data;
  },
  getLeaderboardData: () => _leaderboardData,

  // Quiz question POOL (by level) — always store the full pool, shuffle per session at call site
  setQuizQuestions: (level: number, questions: any[]) => {
    _quizQuestionsCache.set(level, { data: questions, lastAccess: Date.now() });
    evictLRU(_quizQuestionsCache, MAX_QUIZ_CACHE_SIZE);
  },
  getQuizQuestions: (level: number): any[] | null => {
    const entry = _quizQuestionsCache.get(level);
    if (!entry) return null;
    // Check TTL
    if (Date.now() - entry.lastAccess > CACHE_TTL_MS) {
      _quizQuestionsCache.delete(level);
      _quizMaxDisplayCache.delete(level);
      return null;
    }
    entry.lastAccess = Date.now();
    return entry.data;
  },
  clearQuizQuestions: (level?: number) => {
    if (level !== undefined) {
      _quizQuestionsCache.delete(level);
      _quizMaxDisplayCache.delete(level);
    } else {
      _quizQuestionsCache.clear();
      _quizMaxDisplayCache.clear();
    }
  },
  setQuizMaxDisplay: (level: number, n: number) => {
    _quizMaxDisplayCache.set(level, n);
  },
  getQuizMaxDisplay: (level: number): number =>
    _quizMaxDisplayCache.get(level) ?? 5,

  // Practice questions (by topicId-levelN)
  setPracticeQuestions: (key: string, questions: any[]) => {
    _practiceQuestionsCache.set(key, { data: questions, lastAccess: Date.now() });
    evictLRU(_practiceQuestionsCache, MAX_PRACTICE_CACHE_SIZE);
  },
  getPracticeQuestions: (key: string): any[] | null => {
    const entry = _practiceQuestionsCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.lastAccess > CACHE_TTL_MS) {
      _practiceQuestionsCache.delete(key);
      return null;
    }
    entry.lastAccess = Date.now();
    return entry.data;
  },
  clearPracticeQuestions: (key?: string) => {
    if (key !== undefined) _practiceQuestionsCache.delete(key);
    else _practiceQuestionsCache.clear();
  },

  /** Periodic cleanup — call from app lifecycle (e.g., AppState change to background) */
  pruneStaleEntries: () => {
    evictStale(_quizQuestionsCache);
    evictStale(_practiceQuestionsCache);
    // Also prune maxDisplay entries whose quiz data was evicted
    for (const level of _quizMaxDisplayCache.keys()) {
      if (!_quizQuestionsCache.has(level)) {
        _quizMaxDisplayCache.delete(level);
      }
    }
  },

  clearAll: () => {
    _userData = null;
    _quizzesData = null;
    _leaderboardData = null;
    _quizQuestionsCache.clear();
    _quizMaxDisplayCache.clear();
    _practiceQuestionsCache.clear();
  },
};
