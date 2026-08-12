// utils/scoreWriter.ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FB from "./firebaseService";
import { updateUserStreak } from "./streakManager";

const PENDING_SCORES_KEY = "pendingBotBattleScores";

export interface PendingScoreWrite {
  userId: string;
  scoreToAdd: number;
  timestamp: number;
  battleId: string;
}

/**
 * Generate a unique battle ID for idempotency.
 * Uses timestamp + random suffix to avoid collisions without external dependencies.
 */
function generateBattleId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `battle_${timestamp}_${random}`;
}

/**
 * Read existing pending score writes from AsyncStorage.
 */
async function getPendingWrites(): Promise<PendingScoreWrite[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_SCORES_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as PendingScoreWrite[];
  } catch {
    return [];
  }
}

/**
 * Save pending score writes to AsyncStorage.
 */
async function savePendingWrites(writes: PendingScoreWrite[]): Promise<void> {
  try {
    await AsyncStorage.setItem(PENDING_SCORES_KEY, JSON.stringify(writes));
  } catch (error) {
    console.error("[ScoreWriter] Failed to save pending writes:", error);
  }
}

/**
 * Persist the final bot battle score to Firebase and update the player's streak.
 *
 * On success, returns normally.
 * On failure (network error), stores a PendingScoreWrite in AsyncStorage for later retry.
 */
export async function persistResults(
  userId: string,
  score: number
): Promise<void> {
  if (score <= 0) return;

  const battleId = generateBattleId();

  try {
    // Use cached totalPoints from UserListenerService to avoid a Firebase read
    const { default: UserListenerService } = await import('./UserListenerService');
    const cachedData = UserListenerService.getInstance().getLastData();
    const currentTotalPoints = cachedData?.totalPoints || 0;
    const newTotalPoints = currentTotalPoints + score;

    await FB.updateUserData(userId, {
      totalPoints: newTotalPoints,
    });

    // Refresh cache so subsequent reads are accurate
    UserListenerService.getInstance().refresh().catch(() => {});

    // Update the player's streak
    await updateUserStreak();
  } catch (error) {
    console.warn(
      "[ScoreWriter] Firebase write failed, storing for retry:",
      error
    );

    // Store pending write for later retry
    const pending: PendingScoreWrite = {
      userId,
      scoreToAdd: score,
      timestamp: Date.now(),
      battleId,
    };

    const existingWrites = await getPendingWrites();
    existingWrites.push(pending);
    await savePendingWrites(existingWrites);
  }
}

/**
 * Retry any pending score writes from previous sessions.
 * Called on app launch to flush failed writes.
 */
export async function retryPendingWrites(): Promise<void> {
  const pendingWrites = await getPendingWrites();
  if (pendingWrites.length === 0) return;

  const stillPending: PendingScoreWrite[] = [];

  for (const entry of pendingWrites) {
    try {
      // Replicate the same Firebase write logic as persistResults
      const { data: statsData } = await FB.safeGet(
        FB.getUserStatsRef(entry.userId),
        "ScoreWriter-retry"
      );
      const currentTotalPoints = statsData?.totalPoints || 0;
      const newTotalPoints = currentTotalPoints + entry.scoreToAdd;

      await FB.updateUserData(entry.userId, {
        totalPoints: newTotalPoints,
      });

      // Update streak on successful retry
      await updateUserStreak();
      // Success — entry is not added to stillPending, effectively removing it
    } catch (error) {
      console.warn(
        "[ScoreWriter] Retry failed for battle:",
        entry.battleId,
        error
      );
      // Leave the entry for next retry attempt
      stillPending.push(entry);
    }
  }

  // Save the updated pending list (only entries that failed again)
  await savePendingWrites(stillPending);
}
