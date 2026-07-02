// utils/UserListenerService.ts
import { onValue, off, ref, DatabaseReference } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

type UserData = Record<string, any>;
type Subscriber = (data: UserData) => void;

/**
 * Centralized pub/sub layer that maintains exactly one `onValue` subscription
 * to the authenticated user's document and fans updates out to screen-level subscribers.
 *
 * Validates: Requirements 5.1, 5.2, 5.3, 5.6
 */
class UserListenerService {
  private static instance: UserListenerService | null = null;
  private subscribers = new Set<Subscriber>();
  private unsubscribeFirebase: (() => void) | null = null;
  private lastData: UserData | null = null;
  private activeUserId: string | null = null;

  static getInstance(): UserListenerService {
    if (!UserListenerService.instance) {
      UserListenerService.instance = new UserListenerService();
    }
    return UserListenerService.instance;
  }

  /** Start listening to a user's data. Idempotent — no-ops if already listening for same user. */
  start(userId: string): void {
    if (this.activeUserId === userId && this.unsubscribeFirebase) return;

    // Tear down any existing listener (e.g., user switched accounts)
    this.stop();

    this.activeUserId = userId;
    const userRef: DatabaseReference = ref(database, `users/${userId}`);

    const handler = (snapshot: any) => {
      if (snapshot.exists()) {
        this.lastData = snapshot.val();
        this.notifyAll();
      }
    };

    onValue(userRef, handler);
    this.unsubscribeFirebase = () => off(userRef, "value", handler);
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

  /** Detach the Firebase listener and clear state. Called on sign-out. */
  stop(): void {
    if (this.unsubscribeFirebase) {
      this.unsubscribeFirebase();
      this.unsubscribeFirebase = null;
    }
    this.subscribers.clear();
    this.lastData = null;
    this.activeUserId = null;
  }

  /** Get last known data synchronously (for non-reactive access). */
  getLastData(): UserData | null {
    return this.lastData;
  }

  private notifyAll(): void {
    for (const subscriber of this.subscribers) {
      subscriber(this.lastData!);
    }
  }
}

export default UserListenerService;
