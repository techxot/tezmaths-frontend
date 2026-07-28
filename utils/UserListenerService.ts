// utils/UserListenerService.ts
import { onValue, off, ref, DatabaseReference } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

type UserData = Record<string, any>;
type Subscriber = (data: UserData) => void;

/**
 * Centralized pub/sub layer that maintains THREE `onValue` subscriptions:
 *   - users/{userId}/profile (username, fullName, avatar, email, etc.)
 *   - users/{userId}/stats (totalPoints, highScore, streak, currentLevel, etc.)
 *   - users/{userId}/progress (completedLevels, completedQuizzes, etc.)
 *
 * Merges all three into a single flat object before notifying subscribers.
 * This prevents screens from needing separate one-shot reads for progress data
 * (e.g. achievements, home screen completedLevels derivation).
 */
class UserListenerService {
  private static instance: UserListenerService | null = null;
  private subscribers = new Set<Subscriber>();
  private unsubscribeProfile: (() => void) | null = null;
  private unsubscribeStats: (() => void) | null = null;
  private unsubscribeProgress: (() => void) | null = null;
  private lastData: UserData | null = null;
  private activeUserId: string | null = null;

  // Partial data from each subnode
  private profileData: UserData | null = null;
  private statsData: UserData | null = null;
  private progressData: UserData | null = null;

  static getInstance(): UserListenerService {
    if (!UserListenerService.instance) {
      UserListenerService.instance = new UserListenerService();
    }
    return UserListenerService.instance;
  }

  /** Start listening to a user's profile + stats + progress subnodes. Idempotent — no-ops if already listening for same user. */
  start(userId: string): void {
    if (this.activeUserId === userId && this.unsubscribeProfile) return;

    // Tear down any existing listeners (e.g., user switched accounts)
    this.stop();

    this.activeUserId = userId;

    // ─── Profile listener ─────────────────────────────────────────────────
    const profileRef: DatabaseReference = ref(database, `users/${userId}/profile`);
    const profileHandler = (snapshot: any) => {
      this.profileData = snapshot.exists() ? snapshot.val() : {};
      this.mergeAndNotify();
    };
    onValue(profileRef, profileHandler);
    this.unsubscribeProfile = () => off(profileRef, "value", profileHandler);

    // ─── Stats listener ───────────────────────────────────────────────────
    const statsRef: DatabaseReference = ref(database, `users/${userId}/stats`);
    const statsHandler = (snapshot: any) => {
      this.statsData = snapshot.exists() ? snapshot.val() : {};
      this.mergeAndNotify();
    };
    onValue(statsRef, statsHandler);
    this.unsubscribeStats = () => off(statsRef, "value", statsHandler);

    // ─── Progress listener ────────────────────────────────────────────────
    // Listened to so achievements and home can read completedLevels without
    // extra one-shot reads duplicating what the listener already streams.
    const progressRef: DatabaseReference = ref(database, `users/${userId}/progress`);
    const progressHandler = (snapshot: any) => {
      this.progressData = snapshot.exists() ? snapshot.val() : {};
      this.mergeAndNotify();
    };
    onValue(progressRef, progressHandler);
    this.unsubscribeProgress = () => off(progressRef, "value", progressHandler);
  }

  /** Subscribe a screen to user data updates. Returns unsubscribe function. */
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

  /** Detach Firebase listeners and clear state. Called on sign-out. */
  stop(): void {
    if (this.unsubscribeProfile) {
      this.unsubscribeProfile();
      this.unsubscribeProfile = null;
    }
    if (this.unsubscribeStats) {
      this.unsubscribeStats();
      this.unsubscribeStats = null;
    }
    if (this.unsubscribeProgress) {
      this.unsubscribeProgress();
      this.unsubscribeProgress = null;
    }
    this.subscribers.clear();
    this.lastData = null;
    this.profileData = null;
    this.statsData = null;
    this.progressData = null;
    this.activeUserId = null;
  }

  /** Get last known data synchronously (for non-reactive access). */
  getLastData(): UserData | null {
    return this.lastData;
  }

  /** Merge profile + stats + progress into a single flat object and notify subscribers. */
  private mergeAndNotify(): void {
    // Wait until at least one subnode has fired before notifying
    if (this.profileData === null && this.statsData === null) return;

    this.lastData = {
      ...(this.profileData || {}),
      ...(this.statsData || {}),
      ...(this.progressData || {}),
    };
    this.notifyAll();
  }

  private notifyAll(): void {
    for (const subscriber of this.subscribers) {
      subscriber(this.lastData!);
    }
  }
}

export default UserListenerService;
