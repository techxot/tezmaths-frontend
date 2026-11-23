// utils/UserListenerService.ts
import { get, ref, update, remove } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

type UserData = Record<string, any>;
type Subscriber = (data: UserData) => void;

/**
 * Centralized user data service — fetch-on-demand with in-memory cache.
 *
 * BANDWIDTH OPTIMIZATION:
 *  - Profile (name, email, avatar) is fetched ONCE on cold start and cached in memory.
 *    It never changes during quiz/practice play, so re-fetching it on every level pass
 *    was downloading ~1-2MB of redundant data repeatedly.
 *  - Legacy contacts under profile are pruned immediately via direct top-level remove().
 *  - refresh() (called after completing quiz levels or score updates) ONLY fetches lightweight
 *    stats and progress subnodes (~500 bytes), avoiding massive profile re-downloads.
 */

const CACHE_TTL_MS = Infinity;

class UserListenerService {
  private static instance: UserListenerService | null = null;
  private subscribers = new Set<Subscriber>();
  private lastData: UserData | null = null;
  private cachedProfile: Record<string, any> | null = null;
  private lastFetchTime = 0;
  private activeUserId: string | null = null;
  private fetchInProgress: Promise<void> | null = null;

  static getInstance(): UserListenerService {
    if (!UserListenerService.instance) {
      UserListenerService.instance = new UserListenerService();
    }
    return UserListenerService.instance;
  }

  /**
   * Start tracking a user. Issues an immediate get() if cache is cold.
   * Idempotent — no-ops if already loaded for the same user within TTL.
   */
  start(userId: string): void {
    if (this.activeUserId !== userId) {
      // User switched — clear old data
      this.lastData = null;
      this.cachedProfile = null;
      this.lastFetchTime = 0;
      this.activeUserId = userId;
    }
    // Kick off initial fetch (non-blocking) with profile fetch enabled
    this._fetchIfStale(userId, true).catch(() => {});
  }

  /**
   * Pause — hook for background state. Keeps connection steady.
   */
  pause(): void {
    // Intentionally no-op: keeping socket online avoids hanging writes/reads
  }

  /**
   * Resume — refresh cache if needed when app returns to foreground.
   * Does NOT re-fetch profile since profile never changes while backgrounded.
   */
  async resume(): Promise<void> {
    if (!this.activeUserId) return;
    await this._fetchIfStale(this.activeUserId, false);
  }

  /**
   * Optimistically update stats & progress in memory and notify all subscribers immediately.
   * Eliminates 100% of read-after-write network round-trips after level completion.
   */
  updateStatsLocally(partialStats: Record<string, any>): void {
    let updatedCompleted = this.lastData?.completedLevels;
    if (partialStats.completedLevels) {
      if (Array.isArray(partialStats.completedLevels)) {
        updatedCompleted = partialStats.completedLevels;
      } else if (typeof partialStats.completedLevels === 'object') {
        updatedCompleted = {
          ...(typeof updatedCompleted === 'object' ? updatedCompleted : {}),
          ...partialStats.completedLevels,
        };
      }
    }

    this.lastData = {
      ...(this.lastData || {}),
      ...partialStats,
      ...(updatedCompleted !== undefined ? { completedLevels: updatedCompleted } : {}),
    };
    this.lastFetchTime = Date.now();
    this._notifyAll();
  }

  /**
   * Optimistically update profile in memory and notify all subscribers immediately.
   * Zero network latency, instant UI update across all screens (home, profile, etc.).
   */
  updateProfileLocally(partialProfile: Record<string, any>): void {
    this.cachedProfile = {
      ...(this.cachedProfile || {}),
      ...partialProfile,
    };
    this.lastData = {
      ...(this.lastData || {}),
      ...this.cachedProfile,
    };
    this.lastFetchTime = Date.now();
    this._notifyAll();
  }

  /**
   * Force a fresh read from Firebase, bypassing the TTL.
   * Call this only when true remote invalidation is required.
   */
  async refresh(includeProfile: boolean = false): Promise<void> {
    if (!this.activeUserId) return;
    this.lastFetchTime = 0; // bust cache
    const shouldFetchProf = includeProfile || !this.cachedProfile || !this.cachedProfile.username;
    if (includeProfile) {
      this.cachedProfile = null;
    }
    await this._fetchIfStale(this.activeUserId, shouldFetchProf);
  }

  /** Subscribe to user data updates. Returns unsubscribe function. */
  subscribe(callback: Subscriber): () => void {
    this.subscribers.add(callback);
    // Immediately deliver cached data if available
    if (this.lastData) {
      callback(this.lastData);
    }
    return () => {
      this.subscribers.delete(callback);
    };
  }

  /** Clear all state. Called on sign-out. */
  stop(): void {
    this.subscribers.clear();
    this.lastData = null;
    this.cachedProfile = null;
    this.lastFetchTime = 0;
    this.activeUserId = null;
    this.fetchInProgress = null;
  }

  /** Get last known data synchronously (zero reads). */
  getLastData(): UserData | null {
    return this.lastData;
  }

  /**
   * Get data asynchronously. If in-memory cache exists, returns immediately.
   * If initial fetch is in flight, awaits it.
   * If cache is cold, triggers fetch.
   */
  async getData(userId?: string): Promise<UserData | null> {
    const uid = userId || this.activeUserId;
    if (this.lastData && this.lastFetchTime > 0) {
      return this.lastData;
    }
    if (uid) {
      await this._fetchIfStale(uid, this.cachedProfile === null);
    }
    return this.lastData;
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private async _fetchIfStale(userId: string, shouldFetchProfile: boolean = false): Promise<void> {
    const now = Date.now();
    // Cache is fresh — serve from memory (lastFetchTime = 0 means force refresh)
    if (this.lastData && this.lastFetchTime > 0 && now - this.lastFetchTime < CACHE_TTL_MS) return;

    // Deduplicate concurrent fetch requests (e.g. multiple screens mounting simultaneously)
    if (this.fetchInProgress) {
      await this.fetchInProgress;
      return;
    }

    this.fetchInProgress = this._doFetch(userId, shouldFetchProfile);
    try {
      await this.fetchInProgress;
    } finally {
      this.fetchInProgress = null;
    }
  }

  private async _doFetch(userId: string, shouldFetchProfile: boolean): Promise<void> {
    try {
      const needProfile = shouldFetchProfile || this.cachedProfile === null || !this.cachedProfile.username;

      // Always proactively delete legacy contacts from profile node before reading profile
      if (needProfile) {
        try {
          await remove(ref(database, `users/${userId}/profile/contacts`));
        } catch (_) {}
      }

      // Fetch profile ONLY if cold. Otherwise only fetch lightweight stats + progress (~500 bytes total).
      const [profileSnap, statsSnap, completedLevelsSnap, lastCompletionSnap] = await Promise.all([
        needProfile ? get(ref(database, `users/${userId}/profile`)) : Promise.resolve(null),
        get(ref(database, `users/${userId}/stats`)),
        get(ref(database, `users/${userId}/progress/completedLevels`)),
        // completedQuizzes intentionally excluded — it grows unbounded (1 entry per quiz played)
        // and is only needed for the home screen "completed levels" display which completedLevels already covers.
        // Including it here caused ~50-200 KB extra download per refresh() call.
        get(ref(database, `users/${userId}/progress/lastCompletionDate`)),
      ]);

      // Guard: user may have changed or signed out while fetch was in flight
      if (this.activeUserId !== userId) return;

      if (profileSnap && profileSnap.exists()) {
        const rawProfile = { ...profileSnap.val() };
        // If legacy contacts exist under profile, migrate them to users/${userId}/contacts
        // and delete from profile immediately
        if (rawProfile.contacts) {
          const legacyContacts = rawProfile.contacts;
          delete rawProfile.contacts;
          update(ref(database, `users/${userId}/contacts`), legacyContacts).catch(() => {});
          remove(ref(database, `users/${userId}/profile/contacts`)).catch(() => {});
        }
        delete rawProfile.practiceProgress;
        this.cachedProfile = rawProfile;
      } else if (!this.cachedProfile) {
        this.cachedProfile = {};
      }

      this.lastData = {
        ...this.cachedProfile,
        ...(statsSnap.exists() ? statsSnap.val() : {}),
        // Merge specific progress fields — practiceProgress and completedQuizzes deliberately excluded
        // practiceProgress: managed by practiceProgressService with its own cache
        // completedQuizzes: grows unbounded, not needed in hot-path cache
        ...(completedLevelsSnap.exists() ? { completedLevels: completedLevelsSnap.val() } : {}),
        ...(lastCompletionSnap.exists() ? { lastCompletionDate: lastCompletionSnap.val() } : {}),
      };
      this.lastFetchTime = Date.now();
      this._notifyAll();
    } catch {
      // Network error — keep serving stale cache rather than clearing it
    }
  }

  private _notifyAll(): void {
    for (const subscriber of this.subscribers) {
      subscriber(this.lastData!);
    }
  }
}

export default UserListenerService;
