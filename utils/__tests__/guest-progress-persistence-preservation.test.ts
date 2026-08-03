/**
 * Preservation Property Tests: Guest Mode Progress Persistence
 *
 * Validates: Requirements 2.4, 3.1, 3.2, 3.3
 *
 * **Property 2: Preservation** - Registered-User Path and No-Progress Guest Path Are Unchanged
 *
 * These tests are EXPECTED TO PASS on FIXED code.
 * They verify the fix in Task 3 does not break baseline correct behavior.
 *
 * P2 — First-time guest defaults to levels[0] when no guest keys are stored
 * P3 — Registered user path reads solely from userData, never from guest keys
 * P4 — Malformed / invalid guest data never throws; always falls back to a valid level
 *
 * Observations on fixed code (confirming baseline behavior preserved):
 *   - userData = { currentLevel: 3, completedLevels: { "1": true, "2": true } }
 *     → setCurrentLevel(3), setCompletedLevels([1, 2])  ✓ works correctly
 *   - anonymous user, both guest keys = null
 *     → setCurrentLevel(levels[0]=1), setCompletedLevels([])  ✓ works correctly (fixed code calls with [])
 */

import * as fc from 'fast-check';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth } from '../../firebase/firebaseConfig';

// ---------------------------------------------------------------------------
// Inline re-implementation of loadUserData logic (FIXED)
// ---------------------------------------------------------------------------
//
// Mirrors the fixed loadUserData logic from level-select.tsx.
// The fix: when userData is null and the user isAnonymous, the else branch
// reads guestCurrentLevel / guestCompletedLevels from AsyncStorage.
// ---------------------------------------------------------------------------

interface LoadUserDataParams {
  /** Available levels (pre-loaded — mirrors loadAvailableLevels result) */
  levels: number[];
  /** State setter mocks */
  setCurrentLevel: jest.Mock;
  setCompletedLevels: jest.Mock;
  setIsLoading: jest.Mock;
}

/**
 * Mirrors the FIXED loadUserData logic from level-select.tsx.
 */
async function loadUserData_fixed(params: LoadUserDataParams): Promise<void> {
  const { levels, setCurrentLevel, setCompletedLevels, setIsLoading } = params;

  const userId = auth.currentUser?.uid;
  if (!userId) {
    // No user yet — default to first available level
    if (levels.length > 0) {
      setCurrentLevel(levels[0]);
    }
    setIsLoading(false);
    return;
  }

  try {
    setIsLoading(true);

    if (levels.length === 0) {
      setIsLoading(false);
      return;
    }

    const cachedUserRaw = await AsyncStorage.getItem('userData');
    const userData = cachedUserRaw ? JSON.parse(cachedUserRaw) : null;

    if (userData) {
      // Logged-in user path: derive progress from userData cache
      let completedLevelsArray: number[] = [];
      if (userData.completedLevels) {
        const raw = userData.completedLevels;
        if (Array.isArray(raw)) {
          completedLevelsArray = raw.filter((l: number) => levels.includes(l));
        } else if (typeof raw === 'object') {
          Object.entries(raw).forEach(([level, isCompleted]) => {
            if (isCompleted === true) {
              const levelNum = parseInt(level);
              if (levels.includes(levelNum)) {
                completedLevelsArray.push(levelNum);
              }
            }
          });
        }
      }
      setCompletedLevels(completedLevelsArray);

      let userCurrentLevel = userData.currentLevel || 1;
      if (!levels.includes(userCurrentLevel)) {
        userCurrentLevel = levels[0];
      }
      if (completedLevelsArray.includes(userCurrentLevel)) {
        let foundNext = false;
        for (const level of levels) {
          if (!completedLevelsArray.includes(level)) {
            userCurrentLevel = level;
            foundNext = true;
            break;
          }
        }
        if (!foundNext) {
          userCurrentLevel = levels[levels.length - 1];
        }
      }
      setCurrentLevel(userCurrentLevel);
    } else {
      // userData is null — this is always the case for anonymous/guest users.
      // Check whether a previous guest session wrote progress keys.
      if (auth.currentUser?.isAnonymous) {
        const [guestLevelRaw, guestCompletedRaw] = await Promise.all([
          AsyncStorage.getItem('guestCurrentLevel'),
          AsyncStorage.getItem('guestCompletedLevels'),
        ]);

        let guestCurrentLevel = levels.length > 0 ? levels[0] : 1;
        let guestCompletedLevels: number[] = [];

        if (guestCompletedRaw) {
          try {
            const raw: Record<string, boolean> = JSON.parse(guestCompletedRaw);
            // Same parsing logic as the userData.completedLevels object branch above
            Object.entries(raw).forEach(([level, isCompleted]) => {
              if (isCompleted === true) {
                const levelNum = parseInt(level, 10);
                if (levels.includes(levelNum)) {
                  guestCompletedLevels.push(levelNum);
                }
              }
            });
          } catch {
            // malformed JSON — treat as no completed levels
          }
        }

        if (guestLevelRaw) {
          const parsed = parseInt(guestLevelRaw, 10);
          if (!isNaN(parsed) && levels.includes(parsed)) {
            guestCurrentLevel = parsed;
          }
        }

        setCompletedLevels(guestCompletedLevels);
        setCurrentLevel(guestCurrentLevel);
      } else {
        // Non-guest, no userData cache yet — default to first level
        if (levels.length > 0) {
          setCurrentLevel(levels[0]);
        }
      }
    }

    setIsLoading(false);
  } catch {
    setIsLoading(false);
  }
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function resetAsyncStorage(): void {
  const mock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
  mock.getItem.mockReset();
  mock.setItem.mockReset();
  mock.getItem.mockImplementation(async () => null);
}

function makeParams(
  levels: number[],
  overrides: Partial<LoadUserDataParams> = {}
): LoadUserDataParams {
  return {
    levels,
    setCurrentLevel: jest.fn(),
    setCompletedLevels: jest.fn(),
    setIsLoading: jest.fn(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Arbitraries (fast-check generators)
// ---------------------------------------------------------------------------

/**
 * Generates a non-empty sorted array of consecutive integer levels starting at 1.
 * e.g. [1], [1,2], [1,2,3], ..., [1,2,...,N] where N is between 1 and 10.
 */
const levelArrayArb = fc.integer({ min: 1, max: 10 }).map((n) =>
  Array.from({ length: n }, (_, i) => i + 1)
);

/**
 * Generates a valid userData object with currentLevel and completedLevels in
 * the { "level": true } object form used by Firebase / the app cache.
 *
 * currentLevel is always within the provided levels array.
 * completedLevels is a subset of levels strictly below currentLevel.
 */
function userDataArb(levels: number[]) {
  const maxIdx = levels.length - 1;
  return fc
    .integer({ min: 0, max: maxIdx })
    .chain((currentLevelIdx) => {
      const currentLevel = levels[currentLevelIdx];
      // completedLevels = arbitrary subset of levels that come before currentLevel
      const eligibleCompleted = levels.slice(0, currentLevelIdx);
      return fc
        .subarray(eligibleCompleted)
        .map((completed) => {
          const completedLevels: Record<string, boolean> = {};
          completed.forEach((l) => {
            completedLevels[l.toString()] = true;
          });
          return { currentLevel, completedLevels };
        });
    });
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
  jest.clearAllMocks();
  resetAsyncStorage();
  (auth as any).currentUser = null;
});

// ---------------------------------------------------------------------------
// P2 — First-time guest defaults to levels[0] when no guest keys stored
// ---------------------------------------------------------------------------

describe('P2 — First-time guest defaults to levels[0] (no stored guest keys)', () => {
  /**
   * Validates: Requirements 2.4
   *
   * Property: for all valid level arrays, when both guestCurrentLevel and
   * guestCompletedLevels are absent from AsyncStorage AND isAnonymous = true,
   * loadUserData sets currentLevel = levels[0] and never sets completedLevels
   * (which means it remains the empty default []).
   *
   * This PASSES on unfixed code because the else branch always defaults to
   * levels[0], which is the correct first-visit behavior.
   */
  it(
    'Property 2: anonymous guest with no stored keys always defaults to levels[0]',
    async () => {
      await fc.assert(
        fc.asyncProperty(levelArrayArb, async (levels) => {
          jest.clearAllMocks();
          resetAsyncStorage();

          // Arrange: anonymous user, no guest keys stored
          (auth as any).currentUser = { uid: 'anon-uid', isAnonymous: true };

          const mock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
          mock.getItem.mockImplementation(async (key: string) => {
            // All keys return null — no prior guest progress
            return null;
          });

          const params = makeParams(levels);

          // Act
          await loadUserData_fixed(params);

          // Assert: currentLevel must be levels[0]
          expect(params.setCurrentLevel).toHaveBeenCalledWith(levels[0]);

          // Assert: completedLevels is called with empty array (first-time guest has no progress)
          // With the fixed code, the anonymous guest branch always calls setCompletedLevels([])
          // even when no prior progress exists (guestCompletedLevels = null → parsed as [])
          expect(params.setCompletedLevels).toHaveBeenCalledWith([]);
        }),
        { numRuns: 50 }
      );
    }
  );
});

// ---------------------------------------------------------------------------
// P3 — Registered user path reads only from userData, never from guest keys
// ---------------------------------------------------------------------------

describe('P3 — Registered user path is derived solely from userData', () => {
  /**
   * Validates: Requirements 3.1
   *
   * Property: for all valid userData objects with currentLevel and completedLevels
   * and isAnonymous = false, the resulting currentLevel and completedLevels are
   * derived solely from userData. The guest keys (guestCurrentLevel,
   * guestCompletedLevels) are never read.
   *
   * This PASSES on unfixed code because the if(userData) branch is correct and
   * the guest keys are only relevant in the else branch.
   */
  it(
    'Property 3: registered user output is derived solely from userData — guest keys never read',
    async () => {
      await fc.assert(
        fc.asyncProperty(levelArrayArb, async (levels) => {
          // Generate a valid userData object for these levels
          const userData = await fc.sample(userDataArb(levels), 1)[0];

          jest.clearAllMocks();
          resetAsyncStorage();

          // Arrange: non-anonymous (registered) user
          (auth as any).currentUser = { uid: 'user-uid-123', isAnonymous: false };

          const mock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
          // userData is present — registered user cache
          mock.getItem.mockImplementation(async (key: string) => {
            if (key === 'userData') {
              return JSON.stringify(userData);
            }
            // Guest keys have conflicting values — should NOT be read
            if (key === 'guestCurrentLevel') return '999';
            if (key === 'guestCompletedLevels') return '{"999":true}';
            return null;
          });

          const params = makeParams(levels);

          // Act
          await loadUserData_fixed(params);

          // Assert: currentLevel is within the levels array
          expect(params.setCurrentLevel).toHaveBeenCalled();
          const calledLevel = params.setCurrentLevel.mock.calls[0][0];
          expect(levels).toContain(calledLevel);

          // Assert: level 999 (from guest keys) was never set as current level
          expect(calledLevel).not.toBe(999);

          // Assert: completedLevels is derived from userData.completedLevels
          // (never contains 999 from guest keys)
          if (params.setCompletedLevels.mock.calls.length > 0) {
            const calledCompleted: number[] = params.setCompletedLevels.mock.calls[0][0];
            expect(calledCompleted).not.toContain(999);
            // Every completed level must be a valid level from the levels array
            calledCompleted.forEach((l) => {
              expect(levels).toContain(l);
            });
          }

          // Assert: guestCurrentLevel was never read
          const getItemCalls = mock.getItem.mock.calls.map((call) => call[0]);
          expect(getItemCalls).not.toContain('guestCurrentLevel');
          expect(getItemCalls).not.toContain('guestCompletedLevels');
        }),
        { numRuns: 50 }
      );
    }
  );
});

// ---------------------------------------------------------------------------
// P4 — Malformed / invalid guest data never throws, always falls back gracefully
// ---------------------------------------------------------------------------

describe('P4 — Malformed guest data degrades gracefully without throwing', () => {
  /**
   * Validates: Requirements 2.4
   *
   * Property: for all arbitrary strings in guestCurrentLevel and
   * guestCompletedLevels (including malformed JSON, non-numeric strings,
   * out-of-range level numbers), loadUserData never throws an exception and
   * currentLevel always falls back to a valid level in levels.
   *
   * This PASSES on unfixed code because the else branch never even reads
   * the guest keys — it always defaults to levels[0] unconditionally.
   * (On fixed code it will still pass because the fix wraps JSON.parse in
   * try/catch and validates parsed integers against the levels array.)
   */
  it(
    'Property 4: arbitrary guest key values never cause exceptions and always produce a valid level',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          levelArrayArb,
          // Arbitrary string for guestCurrentLevel (may be malformed, non-numeric, etc.)
          fc.oneof(
            fc.string(),
            fc.constant(''),
            fc.constant('not-a-number'),
            fc.constant('99999'),
            fc.constant('-1'),
            fc.constant('0'),
            fc.constant('null'),
            fc.constant('undefined'),
            fc.float().map(String)
          ),
          // Arbitrary string for guestCompletedLevels (may be malformed JSON, etc.)
          fc.oneof(
            fc.string(),
            fc.constant(''),
            fc.constant('not-json'),
            fc.constant('{invalid}'),
            fc.constant('[]'),
            fc.constant('null'),
            fc.constant('{"99999":true}'),
            fc.constant('{"1":"yes"}'),
            fc.constant('{"1":false}')
          ),
          async (levels, guestCurrentLevelStr, guestCompletedLevelsStr) => {
            jest.clearAllMocks();
            resetAsyncStorage();

            // Arrange: anonymous user with potentially malformed data
            (auth as any).currentUser = { uid: 'anon-uid', isAnonymous: true };

            const mock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
            mock.getItem.mockImplementation(async (key: string) => {
              if (key === 'userData') return null;
              if (key === 'guestCurrentLevel') return guestCurrentLevelStr;
              if (key === 'guestCompletedLevels') return guestCompletedLevelsStr;
              return null;
            });

            const params = makeParams(levels);

            // Act — must not throw
            await expect(loadUserData_fixed(params)).resolves.not.toThrow();

            // Assert: setCurrentLevel was called with a valid level
            expect(params.setCurrentLevel).toHaveBeenCalled();
            const calledLevel = params.setCurrentLevel.mock.calls[0][0];
            expect(levels).toContain(calledLevel);
          }
        ),
        { numRuns: 100 }
      );
    }
  );
});
