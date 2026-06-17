/**
 * Firebase Client SDK Script — Set appConfig values
 *
 * Uses the same firebaseConfig from your app (no Admin SDK needed).
 *
 * IMPORTANT:
 * This script signs in as your admin user to get write access.
 * Your DB rules must allow admin writes using auth.token.admin === true
 * or the signed-in admin must otherwise be allowed to write appConfig.
 *
 * Prerequisites:
 *   npm install firebase
 */

import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInWithEmailAndPassword,
} from "firebase/auth";
import {
  getDatabase,
  ref,
  get,
  update,
} from "firebase/database";

// ─── YOUR FIREBASE CONFIG ──────────────────────────────────────────────────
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
const ADMIN_EMAIL = "tezmaths@admin.com";
const ADMIN_PASSWORD = "admin@t32m392s";

// ─── APP CONFIG VALUES TO SET ──────────────────────────────────────────────
const APP_CONFIG_UPDATES = {
  minimumVersion: "1.1.6",
  minimumAndroidVersionCode: 26,
};

// ─── MAIN ──────────────────────────────────────────────────────────────────
async function setAppConfig() {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getDatabase(app);

  console.log(`🔐 Signing in as ${ADMIN_EMAIL}...`);
  await signInWithEmailAndPassword(auth, ADMIN_EMAIL, ADMIN_PASSWORD);
  console.log("✅ Signed in successfully.");

  console.log("📡 Reading current appConfig...");
  const appConfigRef = ref(db, "appConfig");
  const beforeSnap = await get(appConfigRef);

  if (beforeSnap.exists()) {
    console.log("📦 Current appConfig:");
    console.log(JSON.stringify(beforeSnap.val(), null, 2));
  } else {
    console.log("ℹ️ No existing appConfig found. It will be created.");
  }

  const updates: Record<string, any> = {};
  for (const [key, value] of Object.entries(APP_CONFIG_UPDATES)) {
    updates[`appConfig/${key}`] = value;
  }

  console.log("\n📝 Applying appConfig updates...");
  console.log(JSON.stringify(APP_CONFIG_UPDATES, null, 2));

  await update(ref(db), updates);

  console.log("✅ appConfig updated successfully.");

  const afterSnap = await get(appConfigRef);
  console.log("\n📦 New appConfig:");
  console.log(JSON.stringify(afterSnap.val(), null, 2));

  process.exit(0);
}

setAppConfig().catch((err) => {
  console.error("\n❌ appConfig update failed:", err.message);
  process.exit(1);
});