/**
 * Firebase Read Logger — DEV ONLY
 * Tracks every Firebase RTDB read with path, size, screen, and count.
 * 
 * Usage:
 *   import { fbLog, fbDumpStats } from './firebaseLogger';
 *   // After a get() call:
 *   fbLog('HomeScreen', 'users/{uid}', snapshot.val());
 *   // To see all stats:
 *   fbDumpStats();
 * 
 * Remove or disable before production release.
 */

interface ReadEntry {
  screen: string;
  path: string;
  calls: number;
  totalBytes: number;
  avgBytes: number;
  lastBytes: number;
  lastTime: string;
}

const stats: Record<string, ReadEntry> = {};
let totalReads = 0;
let totalBytes = 0;
let sessionStart = Date.now();

// Enable/disable logging (set to false to disable without removing code)
const ENABLED = __DEV__;

/**
 * Log a Firebase read.
 * Call this after every get(), onValue(), or safeGet() that returns data.
 */
export function fbLog(screen: string, path: string, data: any): void {
  if (!ENABLED) return;

  const size = data ? JSON.stringify(data).length : 0;
  const key = `${screen}::${path}`;

  totalReads++;
  totalBytes += size;

  if (!stats[key]) {
    stats[key] = {
      screen,
      path,
      calls: 0,
      totalBytes: 0,
      avgBytes: 0,
      lastBytes: 0,
      lastTime: '',
    };
  }

  stats[key].calls++;
  stats[key].totalBytes += size;
  stats[key].avgBytes = Math.round(stats[key].totalBytes / stats[key].calls);
  stats[key].lastBytes = size;
  stats[key].lastTime = new Date().toLocaleTimeString();

  // Real-time console log for each read
  console.log(
    `[FB] ${screen} | ${path} | ${(size / 1024).toFixed(1)}KB | Total reads: ${totalReads} | Session: ${(totalBytes / 1024).toFixed(1)}KB`
  );
}

/**
 * Dump all collected stats to console — sorted by total bytes.
 * Call this after a testing session to see which reads are heaviest.
 */
export function fbDumpStats(): void {
  const elapsed = Math.round((Date.now() - sessionStart) / 1000);
  const sorted = Object.values(stats).sort((a, b) => b.totalBytes - a.totalBytes);

  console.log('\n========================================');
  console.log('🔥 FIREBASE READ STATS');
  console.log(`Session: ${elapsed}s | Total Reads: ${totalReads} | Total Download: ${(totalBytes / 1024).toFixed(1)}KB`);
  console.log('========================================');

  sorted.forEach((entry, i) => {
    console.log(
      `${i + 1}. [${entry.screen}] ${entry.path}\n` +
      `   Calls: ${entry.calls} | Total: ${(entry.totalBytes / 1024).toFixed(1)}KB | Avg: ${(entry.avgBytes / 1024).toFixed(1)}KB`
    );
  });

  console.log('========================================');

  // Per-screen summary
  const screenTotals: Record<string, { reads: number; bytes: number }> = {};
  sorted.forEach((entry) => {
    if (!screenTotals[entry.screen]) screenTotals[entry.screen] = { reads: 0, bytes: 0 };
    screenTotals[entry.screen].reads += entry.calls;
    screenTotals[entry.screen].bytes += entry.totalBytes;
  });

  console.log('\n📊 PER-SCREEN SUMMARY:');
  Object.entries(screenTotals)
    .sort(([, a], [, b]) => b.bytes - a.bytes)
    .forEach(([screen, data]) => {
      console.log(`  ${screen}: ${data.reads} reads, ${(data.bytes / 1024).toFixed(1)}KB`);
    });
  console.log('========================================\n');
}

/**
 * Reset all stats (e.g., when starting a new test session)
 */
export function fbResetStats(): void {
  Object.keys(stats).forEach((key) => delete stats[key]);
  totalReads = 0;
  totalBytes = 0;
  sessionStart = Date.now();
  console.log('[FB Logger] Stats reset');
}

/**
 * Get raw stats object (for displaying in a dev UI if needed)
 */
export function fbGetStats() {
  return {
    totalReads,
    totalBytes,
    sessionDuration: Math.round((Date.now() - sessionStart) / 1000),
    entries: Object.values(stats).sort((a, b) => b.totalBytes - a.totalBytes),
  };
}
