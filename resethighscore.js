/**
 * Firebase Client SDK Script — Reset all user highScore data
 * 
 * Uses the same firebaseConfig from your app (no Admin SDK needed).
 * 
 * IMPORTANT: This script signs in as your admin user to get write access.
 * Your DB rules allow: auth.uid === $uid OR auth.token.admin === true
 * So we sign in as admin, then write to all users using the admin custom claim.
 * 
 * BUT — if your admin user doesn't have the "admin" custom claim on the CLIENT,
 * you can instead temporarily loosen the rules OR sign in as each user (not practical).
 * 
 * SIMPLEST APPROACH USED HERE:
 * Sign in with admin email+password, then do multi-path update.
 * Your rules for users/$uid allow write if auth.uid === $uid OR auth.token.admin === true.
 * So this works ONLY if your admin Firebase account has auth.token.admin === true custom claim.
 * 
 * Prerequisites:
 *   npm install firebase
 */

import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInWithEmailAndPassword,
} from "firebase/auth";
import { getDatabase, ref, get, update } from "firebase/database";

// ─── YOUR FIREBASE CONFIG (copied from firebaseConfig.ts) ──────────────────
const firebaseConfig = {
  apiKey: "AIzaSyBGfk9QuJ7MIwtO3N0dUVUl8J9fHHxtx0Q",
  authDomain: "tezmathsinnovations.firebaseapp.com",
  databaseURL:
    "https://tezmathsinnovations-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "tezmathsinnovations",
  storageBucket: "tezmathsinnovations.firebasestorage.app",
  messagingSenderId: "235143806197",
  appId: "1:235143806197:web:83038f294f00e2f85a19bc",
  measurementId: "G-GZQ990NRV3",
};

// ─── ADMIN CREDENTIALS ─────────────────────────────────────────────────────
// The admin account that has auth.token.admin === true custom claim
const ADMIN_EMAIL = "tezmaths@admin.com"; // <-- your admin email
const ADMIN_PASSWORD = "admin@t32m392s"; // <-- fill this in before running

// ─── FIELDS TO RESET ───────────────────────────────────────────────────────
const RESET_FIELDS = {
  highScore: 0,
  highScoreTime: 0,
  // xp: 0,           // uncomment for full wipe
  // totalPoints: 0,  // uncomment for full wipe
};

// ─── MAIN ──────────────────────────────────────────────────────────────────
async function resetAllUsersHighScore() {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getDatabase(app);

  // Step 1: Sign in as admin
  console.log(`🔐 Signing in as ${ADMIN_EMAIL}...`);
  await signInWithEmailAndPassword(auth, ADMIN_EMAIL, ADMIN_PASSWORD);
  console.log("✅ Signed in successfully.");

  // Step 2: Fetch all users
  console.log("📡 Fetching all users from Firebase...");
  const usersSnapshot = await get(ref(db, "users"));

  if (!usersSnapshot.exists()) {
    console.log("⚠️  No users found in database.");
    process.exit(0);
  }

  const users = usersSnapshot.val();
  const uids = Object.keys(users);
  console.log(`👥 Found ${uids.length} users.`);

  // Step 3: Build multi-path update object
  const updates = {};
  let skipped = 0;

  for (const uid of uids) {
    const user = users[uid];

    // Skip admin accounts (same filter as leaderboard)
    if (
      user?.email === "tezmaths@admin.com" ||
      user?.username?.toLowerCase() === "admin"
    ) {
      console.log(`⏭️  Skipping admin: ${user.email || uid}`);
      skipped++;
      continue;
    }

    for (const [field, value] of Object.entries(RESET_FIELDS)) {
      updates[`users/${uid}/${field}`] = value;
    }
  }

  const usersToUpdate = uids.length - skipped;
  const fieldCount = Object.keys(updates).length;

  console.log(`\n📝 Resetting ${fieldCount} fields across ${usersToUpdate} users...`);
  console.log(`   Fields: ${Object.keys(RESET_FIELDS).join(", ")}`);

  // Step 4: Atomic multi-path write
  await update(ref(db), updates);

  console.log("\n🎉 Done! All user highScore data has been reset to 0.");
  console.log(`   ✔ Users updated: ${usersToUpdate}`);
  console.log(`   ✔ Fields reset per user: ${Object.keys(RESET_FIELDS).length}`);
  console.log(`   ✔ Admin accounts skipped: ${skipped}`);

  process.exit(0);
}

resetAllUsersHighScore().catch((err) => {
  console.error("\n❌ Reset failed:", err.message);
  process.exit(1);
});