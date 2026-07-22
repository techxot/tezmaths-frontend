// utils/UserListenerService.ts
import { onValue, off, ref, DatabaseReference } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

type UserData = Record<string, any>;
type Subscriber = (data: UserData) => void;

/**
 * Centralized pub/sub layer that maintains TWO `onValue` subscriptions:
 *   - users/{userId}/profile (username, fullName, avatar, email, etc.)
 *   - users/{userId}/stats (totalPoints, highScore, streak, currentLevel, etc.)
 *
 * Merges both into a single flat object before notifying subscribers,
 * maintaining backward compatibility with the original full-node listener.
 */
class UserListenerService {
  private static instance: UserListenerService | null = null;
  private subscribers = new Set<Subscriber>();
  private unsubscribeProfile: (() => void) | null = null;
  private unsubscribeStats: (() => void) | null = null;
  private lastData: UserData | null = null;
  private activeUserId: string | null = null;

  // Partial data from each subnode
  private profileData: UserData | null = null;
  private statsData: UserData | null = null;

  static getInstance(): UserListenerService {
    if (!UserListenerService.instance) {
      UserListenerService.instance = new UserListenerService();
    }
    return UserListenerService.instance;
  }

  /** Start listening to a user's profile + stats subnodes. Idempotent — no-ops if already listening for same user. */
  start(userId: string): void {
    if (this.activeUserId === userId && this.unsubscribeProfile) return;

    // Tear down any existing listeners (e.g., user switched accounts)
    this.stop();

    this.activeUserId = userId;

    // ─── Profile listener ─────────────────────────────────────────────────
    const profileRef: DatabaseReference = ref(database, `users/${userId}/profile`);
    const profileHandler = (snapshot: any) => {
      if (snapshot.exists()) {
        this.profileData = snapshot.val();
      } else {
        this.profileData = {};
      }
      this.mergeAndNotify();
    };
    onValue(profileRef, profileHandler);
    this.unsubscribeProfile = () => off(profileRef, "value", profileHandler);

    // ─── Stats listener ───────────────────────────────────────────────────
    const statsRef: DatabaseReference = ref(database, `users/${userId}/stats`);
    const statsHandler = (snapshot: any) => {
      if (snapshot.exists()) {
        this.statsData = snapshot.val();
      } else {
        this.statsData = {};
      }
      this.mergeAndNotify();
    };
    onValue(statsRef, statsHandler);
    this.unsubscribeStats = () => off(statsRef, "value", statsHandler);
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
    this.subscribers.clear();
    this.lastData = null;
    this.profileData = null;
    this.statsData = null;
    this.activeUserId = null;
  }

  /** Get last known data synchronously (for non-reactive access). */
  getLastData(): UserData | null {
    return this.lastData;
  }

  /** Merge profile + stats into a single flat object and notify if both have data. */
  private mergeAndNotify(): void {
    // Wait until at least one of the two subnodes has fired
    // (we notify even if only one has data — screens should handle partial gracefully)
    if (this.profileData === null && this.statsData === null) return;

    this.lastData = {
      ...(this.profileData || {}),
      ...(this.statsData || {}),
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
