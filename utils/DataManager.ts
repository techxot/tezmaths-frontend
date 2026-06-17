let _userData: Record<string, any> | null = null;
let _quizzesData: Record<string, any> | null = null;
let _leaderboardData: any[] | null = null;

// L1 in-memory caches — zero latency, eliminates loading spinners on revisit
const _quizQuestionsCache = new Map<number, any[]>(); // keyed by level — stores FULL pool
const _quizMaxDisplayCache = new Map<number, number>(); // keyed by level — stores maxDisplay count
const _practiceQuestionsCache = new Map<string, any[]>(); // keyed by `topicId-levelN` — stores FULL pool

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
    _quizQuestionsCache.set(level, questions);
  },
  getQuizQuestions: (level: number): any[] | null =>
    _quizQuestionsCache.get(level) ?? null,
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
    _practiceQuestionsCache.set(key, questions);
  },
  getPracticeQuestions: (key: string): any[] | null =>
    _practiceQuestionsCache.get(key) ?? null,
  clearPracticeQuestions: (key?: string) => {
    if (key !== undefined) _practiceQuestionsCache.delete(key);
    else _practiceQuestionsCache.clear();
  },

  clearAll: () => {
    _userData = null;
    _quizzesData = null;
    _leaderboardData = null;
    _quizQuestionsCache.clear();
    _practiceQuestionsCache.clear();
  },
};
