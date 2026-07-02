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
 * Writes user data to `users/{userId}` and reserves the username
 * in the `usernames/{normalized}` index simultaneously.
 *
 * @param userId - The Firebase Auth UID of the new user
 * @param username - The chosen username (will be lowercased for the index)
 * @param userData - Additional user fields to write under `users/{userId}`
 * @returns A flat object suitable for passing to Firebase `update(ref(database), updates)`
 */
export function buildRegistrationUpdate(
  userId: string,
  username: string,
  userData: Record<string, any>
): Record<string, any> {
  const normalized = username.toLowerCase();
  return {
    [`users/${userId}/username`]: normalized,
    [`usernames/${normalized}`]: userId,
    ...Object.fromEntries(
      Object.entries(userData).map(([key, val]) => [`users/${userId}/${key}`, val])
    ),
  };
}
