import AsyncStorage from "@react-native-async-storage/async-storage";
import { ref, runTransaction, update } from "firebase/database";
import { auth, database } from "../firebase/firebaseConfig";

export type GameModeKey = "quiz" | "practice" | "botBattle" | "friendBattle";

/**
 * Returns current date string (YYYY-MM-DD) in IST (Asia/Kolkata).
 */
export function getTodayDateString(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
}

/**
 * Tracks unique players per game mode (both daily and all-time) with near-zero Firebase costs.
 *
 * Uses client-side AsyncStorage idempotency:
 * - Daily check: `hasPlayedMode_${mode}_${today}` ensures each active player increments
 *   the daily counter AT MOST ONCE per day, even if they play 50 games today.
 * - Lifetime check: `hasPlayedMode_${mode}_lifetime` ensures each user only increments
 *   the all-time counter once in their lifetime.
 * - Zero Firebase reads, ~20 bytes write at most once/day/mode.
 */
export async function markUserPlayedMode(mode: GameModeKey, targetUserId?: string): Promise<void> {
  try {
    const today = getTodayDateString();
    const dailyKey = `v2_hasPlayedMode_${mode}_${today}`;
    const lifetimeKey = `v2_hasPlayedMode_${mode}_lifetime`;

    const [alreadyTrackedToday, alreadyTrackedLifetime] = await Promise.all([
      AsyncStorage.getItem(dailyKey),
      AsyncStorage.getItem(lifetimeKey),
    ]);

    // 1. Daily tracking (Once per day per mode per device)
    if (alreadyTrackedToday !== "true") {
      const dailyRef = ref(database, `_counts/gameplayByDate/${today}/${mode}`);
      runTransaction(dailyRef, (current) => (current || 0) + 1)
        .then(() => AsyncStorage.setItem(dailyKey, "true"))
        .catch((err) => {
          console.warn(`[uniquePlayerTracker] Daily track error for ${mode}:`, err?.message || err);
        });
    }

    // 2. Lifetime tracking (Once ever per mode per device)
    if (alreadyTrackedLifetime !== "true") {
      const lifetimeRef = ref(database, `_counts/gameplayUsers/${mode}`);
      runTransaction(lifetimeRef, (current) => (current || 0) + 1)
        .then(() => AsyncStorage.setItem(lifetimeKey, "true"))
        .catch((err) => {
          console.warn(`[uniquePlayerTracker] Lifetime track error for ${mode}:`, err?.message || err);
        });
    }

    // 3. User profile flag (fire-and-forget)
    const uid = targetUserId || auth.currentUser?.uid;
    if (uid && (alreadyTrackedToday !== "true" || alreadyTrackedLifetime !== "true")) {
      update(ref(database, `users/${uid}/playedModes`), {
        [mode]: true,
        [`lastPlayedDate_${mode}`]: today,
      }).catch(() => {});
    }
  } catch (err) {
    // Non-blocking: gameplay must never be interrupted by analytics
  }
}
