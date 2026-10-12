// utils/UserListenerService.ts
import { get, ref } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

type UserData = Record<string, any>;
type Subscriber = (data: UserData) => void;

/**
 * Centralized user data service — fetch-on-demand with in-memory cache.
 *
 * BANDWIDTH OPTIMIZATION: Replaced 3 persistent onValue listeners with
 * on-demand get() calls. The previous listener approach re-downloaded all
 * 3 subnodes on every socket reconnect (app foreground, network change),
 * causing ~57MB spikes per reconnect event.
 *
 * Data only changes when the app itself writes it (quiz completion, profile
 * update), so real-time streaming provides zero benefit. Instead:
 *  - First call: 3 parallel get() reads, ~30KB total, cached in memory
 *  - Subsequent calls within TTL: served from memory, 0 Firebase reads
 *  - After write: call refresh() to bust the cache, 1 read
 *  - App foreground: served from cache if fresh, 0 reads
 *
 * Firebase reads: ~1 per session (vs ~1 per foreground event previously).
 */

// No TTL — cache is valid until an explicit refresh() call after a write.
// Data only changes when the app itself writes it (quiz completion, profile update),
// so time-based expiry just wastes Firebase reads.
const CACHE_TTL_MS = Infinity;

class UserListenerService {
  private static instance: UserListenerService | null = null;
  private subscribers = new Set<Subscriber>();
  private lastData: UserData | null = null;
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
      this.lastFetchTime = 0;
      this.activeUserId = userId;
    }
    // Kick off initial fetch (non-blocking)
    this._fetchIfStale(userId).catch(() => {});
  }

  /**
   * Pause — no-op, kept for API compatibility with _layout.tsx.
   * There are no persistent listeners to detach.
   */
  pause(): void {
    // Nothing to pause — no persistent connections
  }

  /**
   * Resume — refresh cache if stale. Replaces the old onValue re-attach.
   * Issues at most 1 Firebase read per CACHE_TTL window.
   */
  async resume(): Promise<void> {
    if (!this.activeUserId) return;
    await this._fetchIfStale(this.activeUserId);
  }

  /**
   * Force a fresh read from Firebase, bypassing the TTL.
   * Call this immediately after any write to the user node
   * (e.g. after updating highScore, completedLevels, streak).
   */
  async refresh(): Promise<void> {
    if (!this.activeUserId) return;
    this.lastFetchTime = 0; // bust cache
    await this._fetchIfStale(this.activeUserId);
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
      await this._fetchIfStale(uid);
    }
    return this.lastData;
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private async _fetchIfStale(userId: string): Promise<void> {
    const now = Date.now();
    // Cache is fresh — serve from memory (lastFetchTime = 0 means force refresh)
    if (this.lastData && this.lastFetchTime > 0 && now - this.lastFetchTime < CACHE_TTL_MS) return;

    // Deduplicate concurrent fetch requests (e.g. multiple screens mounting simultaneously)
    if (this.fetchInProgress) {
      await this.fetchInProgress;
      return;
    }

    this.fetchInProgress = this._doFetch(userId);
    try {
      await this.fetchInProgress;
    } finally {
      this.fetchInProgress = null;
    }
  }

  private async _doFetch(userId: string): Promise<void> {
    try {
      const [profileSnap, statsSnap, progressSnap] = await Promise.all([
        get(ref(database, `users/${userId}/profile`)),
        get(ref(database, `users/${userId}/stats`)),
        get(ref(database, `users/${userId}/progress`)),
      ]);

      // Guard: user may have changed or signed out while fetch was in flight
      if (this.activeUserId !== userId) return;

      this.lastData = {
        ...(profileSnap.exists() ? profileSnap.val() : {}),
        ...(statsSnap.exists() ? statsSnap.val() : {}),
        ...(progressSnap.exists() ? progressSnap.val() : {}),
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
