// utils/practiceProgressService.ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ref, update } from "firebase/database";
import { database } from "../firebase/firebaseConfig";
import * as FB from "./firebaseService";
import UserListenerService from "./UserListenerService";

export interface PracticeProgress {
  level: number;
  completedLevels: number[];
  bestScore?: number;
  bestQuestionsAttempted?: number;
  totalQuestionsAttempted?: number;
  lastScore?: number;
  timeSpent?: number;
}

export interface PracticeSessionStats {
  bestScore?: number;
  bestQuestionsAttempted?: number;
  totalQuestionsAttempted?: number;
  lastScore?: number;
  questionsAttempted?: number;
  correctAnswers?: number;
  timeSpent?: number;
}

class PracticeProgressService {
  private static instance: PracticeProgressService | null = null;

  static getInstance(): PracticeProgressService {
    if (!PracticeProgressService.instance) {
      PracticeProgressService.instance = new PracticeProgressService();
    }
    return PracticeProgressService.instance;
  }

  /**
   * Generates dynamic candidate lookup keys without any hardcoded IDs.
   * e.g. for topicId="-OuvQUrGRN8Xt5vPxur3" & topicName="Addition ":
   * returns ["-OuvQUrGRN8Xt5vPxur3", "addition"]
   */
  getTopicCandidates(topicId?: string, topicName?: string): string[] {
    const keys = new Set<string>();
    if (topicId && typeof topicId === "string") {
      const cleanId = topicId.trim();
      if (cleanId) keys.add(cleanId);
    }
    if (topicName && typeof topicName === "string") {
      const clean = topicName.toLowerCase().trim();
      if (clean) {
        keys.add(clean);
        keys.add(clean.replace(/\s+/g, "_"));
        keys.add(clean.replace(/\s+/g, "-"));
        keys.add(clean.replace(/[^a-z0-9]/g, ""));
      }
    }
    return Array.from(keys).filter((k) => k.length > 0);
  }

  /**
   * Safely parses any raw progress structure (Firebase object, array, or map)
   * into a validated PracticeProgress model. Monotonic and self-reconstructing.
   */
  parseProgress(raw: any, maxLevels: number = 100): PracticeProgress {
    if (!raw || typeof raw !== "object") {
      return { level: 1, completedLevels: [] };
    }

    const rawCompleted = raw.completedLevels;
    let completedLevelsArray: number[] = [];

    if (Array.isArray(rawCompleted)) {
      completedLevelsArray = rawCompleted.filter((l: any) => typeof l === "number" && !isNaN(l));
    } else if (rawCompleted && typeof rawCompleted === "object") {
      Object.entries(rawCompleted).forEach(([k, v]) => {
        if (v === true) {
          const parsed = parseInt(k, 10);
          if (!isNaN(parsed)) completedLevelsArray.push(parsed);
        } else if (typeof v === "number" && !isNaN(v)) {
          completedLevelsArray.push(v);
        }
      });
    }

    const declaredLevel = typeof raw.level === "number" && !isNaN(raw.level) ? raw.level : 1;

    // Self-reconstruct completed levels if level > 1 but completedLevels was omitted
    if (completedLevelsArray.length === 0 && declaredLevel > 1) {
      for (let l = 1; l < declaredLevel; l++) {
        completedLevelsArray.push(l);
      }
    }

    const validCompleted = Array.from(new Set(completedLevelsArray))
      .filter((l) => l <= maxLevels)
      .sort((a, b) => a - b);

    let computedNextLevel = 1;
    for (let l = 1; l <= maxLevels; l++) {
      if (!validCompleted.includes(l)) {
        computedNextLevel = l;
        break;
      }
    }
    if (validCompleted.length >= maxLevels) {
      computedNextLevel = maxLevels;
    }

    // Never drop below declared progress; clamp between 1 and maxLevels
    let finalLevel = Math.max(computedNextLevel, declaredLevel);
    finalLevel = Math.min(Math.max(1, finalLevel), maxLevels);

    return {
      level: finalLevel,
      completedLevels: validCompleted,
      bestScore: raw.bestScore ?? 0,
      bestQuestionsAttempted: raw.bestQuestionsAttempted ?? 0,
      totalQuestionsAttempted: raw.totalQuestionsAttempted ?? 0,
      lastScore: raw.lastScore ?? 0,
      timeSpent: raw.timeSpent ?? 0,
    };
  }

  /**
   * Finds the best progress for this topic across any candidate keys
   * in a given practiceProgress dictionary (from memory or Firebase).
   * Strictly enforces exact key matching to prevent cross-topic level leakage.
   */
  findBestInDict(dict: any, candidates: string[], maxLevels: number = 100): PracticeProgress | null {
    if (!dict || typeof dict !== "object") return null;

    let best: PracticeProgress | null = null;
    const lowerCandidates = candidates.map((c) => c.toLowerCase().trim()).filter(Boolean);

    // 1. Check exact candidate matches
    for (const key of candidates) {
      if (dict[key]) {
        const parsed = this.parseProgress(dict[key], maxLevels);
        if (!best || parsed.level > best.level || parsed.completedLevels.length > best.completedLevels.length) {
          best = parsed;
        }
      }
    }

    // 2. Case-insensitive EXACT match only (STRICT equality, never .includes())
    if (!best) {
      for (const [k, v] of Object.entries(dict)) {
        const lowerK = k.toLowerCase().trim();
        for (const c of lowerCandidates) {
          if (lowerK === c) {
            const parsed = this.parseProgress(v, maxLevels);
            if (!best || parsed.level > best.level) {
              best = parsed;
            }
          }
        }
      }
    }

    return best;
  }

  /**
   * Resolves a topic's progress merged with the global maximum level achieved
   * across ANY practice topic (business logic: highest unlocked level is shared).
   */
  resolveProgressWithGlobalMax(
    dict: any,
    candidates: string[],
    cachedGlobalMax: number = 1,
    maxLevels: number = 100
  ): PracticeProgress {
    let globalMax = Math.max(1, cachedGlobalMax);
    const globalCompletedSet = new Set<number>();

    if (dict && typeof dict === "object") {
      for (const [_, val] of Object.entries(dict)) {
        if (val && typeof val === "object") {
          const parsed = this.parseProgress(val, maxLevels);
          if (parsed.level > globalMax) {
            globalMax = parsed.level;
          }
          parsed.completedLevels.forEach((l) => globalCompletedSet.add(l));
        }
      }
    }

    const topicProgress = this.findBestInDict(dict, candidates, maxLevels);
    const effectiveLevel = Math.min(maxLevels, Math.max(globalMax, topicProgress?.level || 1));

    // Ensure all levels below effectiveLevel are marked completed
    if (topicProgress?.completedLevels) {
      topicProgress.completedLevels.forEach((l) => globalCompletedSet.add(l));
    }
    for (let l = 1; l < effectiveLevel; l++) {
      globalCompletedSet.add(l);
    }
    const validCompleted = Array.from(globalCompletedSet)
      .filter((l) => l <= maxLevels)
      .sort((a, b) => a - b);

    return {
      level: effectiveLevel,
      completedLevels: validCompleted,
      bestScore: topicProgress?.bestScore ?? 0,
      bestQuestionsAttempted: topicProgress?.bestQuestionsAttempted ?? 0,
      totalQuestionsAttempted: topicProgress?.totalQuestionsAttempted ?? 0,
      lastScore: topicProgress?.lastScore ?? 0,
      timeSpent: topicProgress?.timeSpent ?? 0,
    };
  }

  /**
   * Retrieves user progress using the 3-tier standard cache strategy:
   * L0 (AsyncStorage) -> L1 (In-Memory UserListener) -> L2 (Firebase RTDB).
   * Enforces business logic: highest level achieved across ANY topic is shared across all topics.
   * Guarantees monotonic progression: level NEVER drops to 1.
   */
  async getProgress(
    userId: string,
    topicId: string,
    topicName?: string,
    maxLevels: number = 100
  ): Promise<PracticeProgress> {
    const candidates = this.getTopicCandidates(topicId, topicName);

    // ── Tier 0: AsyncStorage Instant Cache (0ms latency) ───────────────────────
    let cachedGlobalMax = 1;
    try {
      const globalRaw = await AsyncStorage.getItem(`userProgress_globalMaxLevel_${userId}`);
      if (globalRaw) {
        const parsed = parseInt(globalRaw, 10);
        if (!isNaN(parsed) && parsed > 1) cachedGlobalMax = parsed;
      }
    } catch (_) {}

    let cachedTopicProgress: PracticeProgress | null = null;
    try {
      for (const key of candidates) {
        const raw = await AsyncStorage.getItem(`userProgress_cache_${userId}_${key}`);
        if (raw) {
          cachedTopicProgress = this.parseProgress(JSON.parse(raw), maxLevels);
          break;
        }
      }
    } catch (_) {}

    const effectiveCachedLevel = Math.min(
      maxLevels,
      Math.max(cachedGlobalMax, cachedTopicProgress?.level || 1)
    );

    // If any progress > 1 exists in local storage, return IMMEDIATELY so UI never flashes 1
    if (effectiveCachedLevel > 1) {
      const completedSet = new Set<number>(cachedTopicProgress?.completedLevels || []);
      for (let l = 1; l < effectiveCachedLevel; l++) completedSet.add(l);
      const instantProgress: PracticeProgress = {
        level: effectiveCachedLevel,
        completedLevels: Array.from(completedSet).filter((l) => l <= maxLevels).sort((a, b) => a - b),
        bestScore: cachedTopicProgress?.bestScore ?? 0,
        bestQuestionsAttempted: cachedTopicProgress?.bestQuestionsAttempted ?? 0,
        totalQuestionsAttempted: cachedTopicProgress?.totalQuestionsAttempted ?? 0,
        lastScore: cachedTopicProgress?.lastScore ?? 0,
        timeSpent: cachedTopicProgress?.timeSpent ?? 0,
      };

      // Non-blocking background sync with memory/network to check for any higher levels
      this.syncBackground(userId, candidates, effectiveCachedLevel, maxLevels).catch(() => {});

      return instantProgress;
    }

    // ── Tier 1: Central In-Memory Store (awaits in-flight initial fetch) ────────
    try {
      const userData = await UserListenerService.getInstance().getData(userId);
      const inMemoryDict = userData?.practiceProgress || userData?.progress?.practiceProgress;
      if (inMemoryDict && typeof inMemoryDict === "object") {
        const memProgress = this.resolveProgressWithGlobalMax(inMemoryDict, candidates, cachedGlobalMax, maxLevels);
        if (memProgress && (memProgress.level > 1 || memProgress.completedLevels.length > 0)) {
          AsyncStorage.setItem(`userProgress_globalMaxLevel_${userId}`, memProgress.level.toString()).catch(() => {});
          this.cacheLocally(userId, candidates, memProgress);
          return memProgress;
        }
      }
    } catch (_) {}

    // ── Tier 2: Firebase Realtime Database Full Fetch ──────────────────────────
    try {
      let rtdbDict: any = null;
      const nestedRef = ref(database, `users/${userId}/progress/practiceProgress`);
      const { data: nestedData, exists: nestedExists } = await FB.safeGet(nestedRef);
      if (nestedExists && nestedData && typeof nestedData === "object") {
        rtdbDict = nestedData;
      }

      const rootRef = ref(database, `users/${userId}/practiceProgress`);
      const { data: rootData, exists: rootExists } = await FB.safeGet(rootRef);
      if (rootExists && rootData && typeof rootData === "object") {
        rtdbDict = { ...(rtdbDict || {}), ...rootData };
      }

      if (rtdbDict) {
        const netProgress = this.resolveProgressWithGlobalMax(rtdbDict, candidates, cachedGlobalMax, maxLevels);
        if (netProgress && (netProgress.level > 1 || netProgress.completedLevels.length > 0)) {
          AsyncStorage.setItem(`userProgress_globalMaxLevel_${userId}`, netProgress.level.toString()).catch(() => {});
          this.cacheLocally(userId, candidates, netProgress);
          return netProgress;
        }
      }
    } catch (e) {
      console.warn("[PracticeProgressService] Tier 2 RTDB fetch error:", e);
    }

    // Default for brand new account / never played any practice topic
    if (cachedGlobalMax > 1) {
      const completed: number[] = [];
      for (let l = 1; l < cachedGlobalMax; l++) completed.push(l);
      return { level: cachedGlobalMax, completedLevels: completed };
    }

    return { level: 1, completedLevels: [] };
  }

  /**
   * Saves level pass progress. Guarantees monotonic progression (never downgrades).
   * Synchronously updates AsyncStorage and asynchronously syncs Firebase & UserListener.
   * Crucially updates global max level so ALL topics immediately share the unlocked level.
   */
  async saveLevelPass(
    userId: string,
    topicId: string,
    topicName: string,
    currentLevelPassed: number,
    maxLevels: number = 100
  ): Promise<PracticeProgress> {
    const candidates = this.getTopicCandidates(topicId, topicName);
    const existing = await this.getProgress(userId, topicId, topicName, maxLevels);

    // Merge completed levels
    const merged = new Set<number>(existing.completedLevels);
    merged.add(currentLevelPassed);

    // Advance to next level (capped at maxLevels, never dropping below existing)
    const nextLevel = Math.min(maxLevels, Math.max(existing.level, currentLevelPassed + 1));

    // Ensure all levels below nextLevel are marked completed
    for (let l = 1; l < nextLevel; l++) {
      merged.add(l);
    }
    const completedLevels = Array.from(merged).filter((l) => l <= maxLevels).sort((a, b) => a - b);

    const updated: PracticeProgress = {
      ...existing,
      level: nextLevel,
      completedLevels,
    };

    // 1. Instant local global max update (so ALL topics immediately unlock this level)
    await AsyncStorage.setItem(`userProgress_globalMaxLevel_${userId}`, nextLevel.toString()).catch(() => {});
    await this.cacheLocally(userId, candidates, updated);

    // 2. Write to Firebase RTDB for all candidate keys
    const updates: Record<string, any> = {
      level: nextLevel,
      completedLevels,
    };

    try {
      await Promise.all([
        ...candidates.map((key) =>
          update(ref(database, `users/${userId}/progress/practiceProgress/${key}`), updates)
        ),
        update(ref(database, `users/${userId}/progress/practiceProgress/${topicId}`), updates),
      ]);
    } catch (e) {
      console.warn("[PracticeProgressService] Firebase saveLevelPass non-critical error:", e);
    }

    // 3. Bust central cache so other screens immediately see the new level
    UserListenerService.getInstance().refresh().catch(() => {});

    return updated;
  }

  /**
   * Saves practice session game stats (scores, questions, etc.) without altering level.
   */
  async saveSessionStats(
    userId: string,
    topicId: string,
    topicName: string,
    stats: PracticeSessionStats
  ): Promise<void> {
    const candidates = this.getTopicCandidates(topicId, topicName);
    const payload = {
      ...stats,
      completedAt: Date.now(),
    };

    try {
      await Promise.all(
        candidates.map((key) =>
          update(ref(database, `users/${userId}/progress/practiceProgress/${key}`), payload)
        )
      );
    } catch (e) {
      console.warn("[PracticeProgressService] Firebase saveSessionStats error:", e);
    }
  }

  /**
   * Subscribes a UI screen to live progress updates from UserListenerService.
   * Ensures that real-time updates always respect the global max level across all topics.
   */
  subscribe(
    userId: string,
    topicId: string,
    topicName: string,
    callback: (progress: PracticeProgress) => void,
    maxLevels: number = 100
  ): () => void {
    const candidates = this.getTopicCandidates(topicId, topicName);

    return UserListenerService.getInstance().subscribe(async (userData) => {
      let cachedGlobalMax = 1;
      try {
        const raw = await AsyncStorage.getItem(`userProgress_globalMaxLevel_${userId}`);
        if (raw) {
          const parsed = parseInt(raw, 10);
          if (!isNaN(parsed) && parsed > 1) cachedGlobalMax = parsed;
        }
      } catch (_) {}

      const inMemoryDict = userData?.practiceProgress || userData?.progress?.practiceProgress;
      if (inMemoryDict && typeof inMemoryDict === "object") {
        const progress = this.resolveProgressWithGlobalMax(
          inMemoryDict,
          candidates,
          cachedGlobalMax,
          maxLevels
        );
        if (progress && (progress.level > 1 || progress.completedLevels.length > 0)) {
          if (progress.level > cachedGlobalMax) {
            AsyncStorage.setItem(`userProgress_globalMaxLevel_${userId}`, progress.level.toString()).catch(() => {});
          }
          this.cacheLocally(userId, candidates, progress);
          callback(progress);
        }
      }
    });
  }

  private async syncBackground(
    userId: string,
    candidates: string[],
    currentLevel: number,
    maxLevels: number
  ): Promise<void> {
    try {
      const userData = await UserListenerService.getInstance().getData(userId);
      const inMemoryDict = userData?.practiceProgress || userData?.progress?.practiceProgress;
      if (inMemoryDict && typeof inMemoryDict === "object") {
        const higher = this.resolveProgressWithGlobalMax(inMemoryDict, candidates, currentLevel, maxLevels);
        if (higher && higher.level > currentLevel) {
          await AsyncStorage.setItem(`userProgress_globalMaxLevel_${userId}`, higher.level.toString());
          await this.cacheLocally(userId, candidates, higher);
        }
      }
    } catch (_) {}
  }

  private async cacheLocally(userId: string, candidates: string[], progress: PracticeProgress): Promise<void> {
    const json = JSON.stringify(progress);
    for (const key of candidates) {
      AsyncStorage.setItem(`userProgress_cache_${userId}_${key}`, json).catch(() => {});
    }
  }
}

export const practiceProgressService = PracticeProgressService.getInstance();
