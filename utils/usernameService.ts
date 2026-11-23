import { get, ref } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

/**
 * Checks if a username is available by performing an O(1) lookup
 * on the `usernames/{normalized}` index node.
 *
 * @param username - The username to check
 * @returns true if available, false if taken
 */
export async function checkUsernameAvailability(
  username: string
): Promise<boolean> {
  const normalized = username.toLowerCase();
  const snapshot = await get(ref(database, `usernames/${normalized}`));
  return !snapshot.exists(); // true = available, false = taken
}

/**
 * Builds a multi-path update object for atomic registration writes.
 * Writes user data to split subnodes:
 *   - users/{userId}/profile (profile fields + username)
 *   - users/{userId}/stats (stats fields)
 *   - users/{userId}/progress (progress fields)
 *   - users/{userId}/meta (meta fields)
 * Also reserves the username in the `usernames/{normalized}` index.
 *
 * @param userId - The Firebase Auth UID of the new user
 * @param username - The chosen username (will be lowercased for the index)
 * @param userData - Additional user fields to write (will be auto-categorized)
 * @returns A flat object suitable for passing to Firebase `update(ref(database), updates)`
 */
export function buildRegistrationUpdate(
  userId: string,
  username: string,
  userData: Record<string, any>
): Record<string, any> {
  const normalized = username.toLowerCase();

  // Field categorization
  const PROFILE_FIELDS = [
    "username", "fullName", "avatar", "email", "phoneNumber",
    "photoURL", "providerId", "createdAt",
  ];
  const STATS_FIELDS = [
    "totalPoints", "highScore", "highScoreTime", "streak", "currentLevel",
    "highestCompletedLevelCompleted", "referrals", "referralsSent", "xp",
    "lastPlayedDate", "lastPlayedLevel",
  ];
  const PROGRESS_FIELDS = [
    "completedLevels", "completedQuizzes", "lastCompletionDate", "practiceProgress",
    "levelsScores",
  ];
  const META_FIELDS = [
    "lastActivity",
  ];

  // isnewuser is special — written to BOTH profile (for login checks) and meta
  const DUAL_FIELDS = ["isnewuser"];

  const profile: Record<string, any> = { username: normalized };
  const stats: Record<string, any> = {};
  const progress: Record<string, any> = {};
  const meta: Record<string, any> = {};

  for (const [key, value] of Object.entries(userData)) {
    if (key === "username") continue; // already handled above
    if (DUAL_FIELDS.includes(key)) {
      profile[key] = value;
      meta[key] = value;
    } else if (PROFILE_FIELDS.includes(key)) { profile[key] = value; }
    else if (STATS_FIELDS.includes(key)) { stats[key] = value; }
    else if (PROGRESS_FIELDS.includes(key)) { progress[key] = value; }
    else if (META_FIELDS.includes(key)) { meta[key] = value; }
    else { profile[key] = value; } // fallback: unknown fields go to profile
  }

  const updates: Record<string, any> = {
    [`usernames/${normalized}`]: userId,
  };

  // Write each subnode — only if it has data
  if (Object.keys(profile).length > 0) {
    for (const [k, v] of Object.entries(profile)) {
      updates[`users/${userId}/profile/${k}`] = v;
    }
  }
  if (Object.keys(stats).length > 0) {
    for (const [k, v] of Object.entries(stats)) {
      updates[`users/${userId}/stats/${k}`] = v;
    }
  }
  if (Object.keys(progress).length > 0) {
    for (const [k, v] of Object.entries(progress)) {
      updates[`users/${userId}/progress/${k}`] = v;
    }
  }
  if (Object.keys(meta).length > 0) {
    for (const [k, v] of Object.entries(meta)) {
      updates[`users/${userId}/meta/${k}`] = v;
    }
  }

  return updates;
}
