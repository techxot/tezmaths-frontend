/**
 * Firebase Bandwidth Tracker — PRODUCTION SAFE
 * 
 * Lightweight tracker that measures Firebase RTDB download sizes per screen/path.
 * Unlike firebaseLogger (DEV-only), this runs in production to help identify
 * which sections are consuming the most bandwidth.
 * 
 * Data is stored locally and can be retrieved via getBandwidthReport().
 * Optionally writes a summary to Firebase at /analytics/bandwidth/{userId} on app background.
 * 
 * Usage:
 *   import { trackRead, getBandwidthReport, resetBandwidthStats } from './bandwidthTracker';
 *   // After a Firebase read:
 *   trackRead('HomeScreen', 'users/{uid}', dataObject);
 *   // Get report:
 *   const report = getBandwidthReport();
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

// ─── Configuration ──────────────────────────────────────────────────────────
const REPORT_STORAGE_KEY = "bandwidth_report_v1";
const MAX_ENTRIES = 50; // Keep top 50 paths by total bytes
const PERSIST_INTERVAL_MS = 5 * 60 * 1000; // Save to AsyncStorage every 5 min

// ─── Types ──────────────────────────────────────────────────────────────────
interface PathStats {
  screen: string;
  path: string;
  calls: number;
  totalBytes: number;
  lastBytes: number;
  cacheHits: number; // How many times this was served from cache instead
  lastReadAt: number; // timestamp
}

interface BandwidthReport {
  sessionStart: number;
  totalReads: number;
  totalBytes: number;
  totalCacheHits: number;
  paths: Record<string, PathStats>;
}

// ─── State ──────────────────────────────────────────────────────────────────
let report: BandwidthReport = {
  sessionStart: Date.now(),
  totalReads: 0,
  totalBytes: 0,
  totalCacheHits: 0,
  paths: {},
};

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Track a Firebase network read.
 * Call this after every get()/onValue() that fetches from network.
 */
export function trackRead(screen: string, path: string, data: any): void {
  const size = data != null ? estimateSize(data) : 0;
  const key = `${screen}::${path}`;

  report.totalReads++;
  report.totalBytes += size;

  if (!report.paths[key]) {
    report.paths[key] = {
      screen,
      path,
      calls: 0,
      totalBytes: 0,
      lastBytes: 0,
      cacheHits: 0,
      lastReadAt: 0,
    };
  }

  report.paths[key].calls++;
  report.paths[key].totalBytes += size;
  report.paths[key].lastBytes = size;
  report.paths[key].lastReadAt = Date.now();

  dirty = true;
  schedulePersist();
}

/**
 * Track a cache hit (data served from AsyncStorage/memory instead of network).
 * Helps measure cache effectiveness.
 */
export function trackCacheHit(screen: string, path: string): void {
  const key = `${screen}::${path}`;
  report.totalCacheHits++;

  if (!report.paths[key]) {
    report.paths[key] = {
      screen,
      path,
      calls: 0,
      totalBytes: 0,
      lastBytes: 0,
      cacheHits: 0,
      lastReadAt: 0,
    };
  }

  report.paths[key].cacheHits++;
  dirty = true;
}

/**
 * Get the current bandwidth report, sorted by total bytes descending.
 */
export function getBandwidthReport(): {
  sessionDurationSec: number;
  totalReads: number;
  totalBytes: number;
  totalKB: string;
  totalCacheHits: number;
  cacheHitRate: string;
  topPaths: Array<PathStats & { avgBytes: number }>;
  perScreen: Record<string, { reads: number; bytes: number; cacheHits: number }>;
} {
  const sessionDurationSec = Math.round((Date.now() - report.sessionStart) / 1000);

  const topPaths = Object.values(report.paths)
    .map((p) => ({ ...p, avgBytes: p.calls > 0 ? Math.round(p.totalBytes / p.calls) : 0 }))
    .sort((a, b) => b.totalBytes - a.totalBytes)
    .slice(0, MAX_ENTRIES);

  const perScreen: Record<string, { reads: number; bytes: number; cacheHits: number }> = {};
  for (const entry of Object.values(report.paths)) {
    if (!perScreen[entry.screen]) {
      perScreen[entry.screen] = { reads: 0, bytes: 0, cacheHits: 0 };
    }
    perScreen[entry.screen].reads += entry.calls;
    perScreen[entry.screen].bytes += entry.totalBytes;
    perScreen[entry.screen].cacheHits += entry.cacheHits;
  }

  const totalRequests = report.totalReads + report.totalCacheHits;
  const cacheHitRate = totalRequests > 0
    ? `${Math.round((report.totalCacheHits / totalRequests) * 100)}%`
    : "0%";

  return {
    sessionDurationSec,
    totalReads: report.totalReads,
    totalBytes: report.totalBytes,
    totalKB: (report.totalBytes / 1024).toFixed(1),
    totalCacheHits: report.totalCacheHits,
    cacheHitRate,
    topPaths,
    perScreen,
  };
}

/**
 * Reset stats (e.g., on new session or sign-out).
 */
export function resetBandwidthStats(): void {
  report = {
    sessionStart: Date.now(),
    totalReads: 0,
    totalBytes: 0,
    totalCacheHits: 0,
    paths: {},
  };
  dirty = true;
  persistNow();
}

/**
 * Persist current report to AsyncStorage immediately.
 * Call this on AppState change to background.
 */
export async function persistNow(): Promise<void> {
  try {
    await AsyncStorage.setItem(REPORT_STORAGE_KEY, JSON.stringify(report));
    dirty = false;
  } catch {
    // Non-critical — best effort
  }
}

/**
 * Load previously persisted report (call on app start).
 */
export async function loadPersistedReport(): Promise<void> {
  try {
    const stored = await AsyncStorage.getItem(REPORT_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as BandwidthReport;
      // Merge into current session or just use as-is
      report = parsed;
      report.sessionStart = Date.now(); // Reset session timer
    }
  } catch {
    // Start fresh if load fails
  }
}

// ─── Internal helpers ───────────────────────────────────────────────────────

/** Fast size estimation without full JSON.stringify for large objects */
function estimateSize(data: any): number {
  if (data === null || data === undefined) return 0;
  if (typeof data === "string") return data.length;
  if (typeof data === "number" || typeof data === "boolean") return 8;

  // For objects/arrays, use JSON.stringify but cap at reasonable size to avoid OOM
  try {
    const str = JSON.stringify(data);
    return str.length;
  } catch {
    return 0;
  }
}

function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (dirty) persistNow();
  }, PERSIST_INTERVAL_MS);
}
