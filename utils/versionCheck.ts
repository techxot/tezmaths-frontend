// utils/versionCheck.ts
import Constants from "expo-constants";
import { get, ref } from "firebase/database";
import { database } from "../firebase/firebaseConfig";

// ─── IMPORTANT: Keep these in sync with app.json on every release ────────────
// These are the hardcoded fallbacks used when Constants.expoConfig is unavailable
// at runtime (can happen in some EAS production build configurations).
const HARDCODED_VERSION = "2.11.0";
const HARDCODED_ANDROID_VERSION_CODE = 44;
// ─────────────────────────────────────────────────────────────────────────────

const expoConfig =
  Constants.expoConfig ??
  (Constants as any).manifest2?.extra?.expoClient ??
  null;

const _version = expoConfig?.version ?? null;
const _versionCode = expoConfig?.android?.versionCode ?? null;

// Never allow "0.0.0" — that means config failed to load, not that the app is v0
export const CURRENT_VERSION: string =
  _version && _version !== "0.0.0" ? _version : HARDCODED_VERSION;

export const CURRENT_ANDROID_VERSION_CODE: number =
  _versionCode ? Number(_versionCode) : HARDCODED_ANDROID_VERSION_CODE;

export function isVersionOutdated(current: string, minimum: string): boolean {
  // If version is genuinely unknown, never force-update (fail open, not closed)
  if (!current || current === "0.0.0") return false;

  const curr = current.split(".").map(Number);
  const min = minimum.split(".").map(Number);

  for (let i = 0; i < 3; i++) {
    const c = isNaN(curr[i]) ? 0 : (curr[i] ?? 0);
    const m = isNaN(min[i]) ? 0 : (min[i] ?? 0);
    if (c < m) return true;
    if (c > m) return false;
  }
  return false;
}

export async function getVersionRules(): Promise<{
  minimumVersion: string | null;
  minimumAndroidVersionCode: number | null;
}> {
  try {
    let data: any = null;
    try {
      // 1. Lightweight REST call — avoids initializing persistent WebSocket on cold start
      const dbUrl = database?.app?.options?.databaseURL;
      if (dbUrl) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        const res = await fetch(
          `${dbUrl}/appConfig.json`,
          { signal: controller.signal }
        );
        clearTimeout(timeoutId);
        if (res.ok) {
          data = await res.json();
        }
      }
    } catch (_) {}

    // Fallback to RTDB SDK if REST fetch fails
    if (!data) {
      const snap = await get(ref(database, "appConfig"));
      if (snap.exists()) {
        data = snap.val();
      }
    }

    if (!data) {
      return { minimumVersion: null, minimumAndroidVersionCode: null };
    }

    return {
      minimumVersion: typeof data.minimumVersion === "string" ? data.minimumVersion : null,
      minimumAndroidVersionCode:
        typeof data.minimumAndroidVersionCode === "number"
          ? data.minimumAndroidVersionCode
          : null,
    };
  } catch {
    return { minimumVersion: null, minimumAndroidVersionCode: null };
  }
}

export function isAndroidBuildOutdated(minimumCode: number | null): boolean {
  // If either value is 0/null/unknown, never force-update
  if (!minimumCode || minimumCode <= 0) return false;
  if (!CURRENT_ANDROID_VERSION_CODE || CURRENT_ANDROID_VERSION_CODE <= 0) return false;
  return CURRENT_ANDROID_VERSION_CODE < minimumCode;
}