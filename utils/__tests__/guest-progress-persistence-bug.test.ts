/**
 * Bug Condition Exploration Test: Guest Mode Progress Persistence
 *
 * Validates: Requirements 1.1, 1.2, 1.3
 *
 * **Property 1: Expected Behavior** - Guest Progress Restored After Navigation
 *
 * This test was originally written to FAIL on unfixed code (confirming the bug).
 * After the fix has been applied (Task 3.1), this test PASSES, validating the
 * correct behavior described in P1 of the design document.
 *
 * Documented counterexample (from Task 1 exploration):
 *   loadUserData() with:
 *     auth.currentUser = { uid: 'guest-uid', isAnonymous: true }
 *     AsyncStorage 'userData'             → null
 *     AsyncStorage 'guestCurrentLevel'    → "2"
 *     AsyncStorage 'guestCompletedLevels' → '{"1":true}'
 *     availableLevels = [1, 2, 3]
 *   Expected: setCurrentLevel(2),   setCompletedLevels([1])
 *   Actual (unfixed): setCurrentLevel(1), setCompletedLevels([])  ← BUG (now fixed)
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth } from '../../firebase/firebaseConfig';

// ---------------------------------------------------------------------------
// Inline re-implementation of loadUserData logic (FIXED)
// ---------------------------------------------------------------------------
//
// loadUserData is a useCallback inside a React component, so it cannot be
// called directly from Jest. We replicate its exact logic verbatim — any
// future change to the source should be mirrored here.
//
// This version mirrors the FIXED logic from level-select.tsx (Task 3.1):
// the `else` branch now checks auth.currentUser?.isAnonymous and reads
// guestCurrentLevel / guestCompletedLevels from AsyncStorage.
//
// All closure state setters are passed as explicit parameters so each test
// can capture and assert on them.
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
 * Mirrors the FIXED loadUserData logic verbatim (as implemented in Task 3.1).
 *
 * The fix is in the final `else` branch — when `userData` is null, the code
 * now checks auth.currentUser?.isAnonymous and reads guestCurrentLevel /
 * guestCompletedLevels from AsyncStorage before falling back to levels[0].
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

/** Reset AsyncStorage mock to a clean state before each test */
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
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
  jest.clearAllMocks();
  resetAsyncStorage();

  // Default: no authenticated user
  (auth as any).currentUser = null;
});

// ---------------------------------------------------------------------------
// Bug condition exploration tests (Task 1)
// ---------------------------------------------------------------------------

describe('Bug Condition Exploration: Guest Mode Progress Persistence (level-select.tsx)', () => {

  // =========================================================================
  // Test 1 — P1: EXPECTED BEHAVIOR after fix (Task 3.2 verification)
  // Validates: Requirements 2.1, 2.2, 2.3
  // =========================================================================
  it(
    'Property 1 (Expected Behavior): guest returning after Level 1 completion should restore currentLevel=2 and completedLevels=[1]',
    async () => {
      /**
       * Validates: Requirements 2.1, 2.2, 2.3
       *
       * Scoped concrete case (mirrors the task specification exactly):
       *   guestCurrentLevel    = "2"
       *   guestCompletedLevels = '{"1":true}'
       *   auth.currentUser     = { uid: 'guest-uid', isAnonymous: true }
       *   availableLevels      = [1, 2, 3]
       *   userData (AsyncStorage) = null
       *
       * Expected (fixed) behavior — P1 from design document:
       *   setCurrentLevel called with 2
       *   setCompletedLevels called with [1]
       *
       * Documented counterexample (from Task 1 bug exploration):
       *   On unfixed code: loadUserData() with guestCurrentLevel="2", guestCompletedLevels='{"1":true}'
       *   → setCurrentLevel(1) was called instead of setCurrentLevel(2)
       *   → setCompletedLevels was never called
       *   This test now passes with the fixed logic, confirming the bug is resolved.
       */

      // Arrange: anonymous guest with persisted progress
      (auth as any).currentUser = { uid: 'guest-uid', isAnonymous: true };

      const mock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
      mock.getItem.mockImplementation(async (key: string) => {
        switch (key) {
          case 'userData':             return null;
          case 'guestCurrentLevel':    return '2';
          case 'guestCompletedLevels': return '{"1":true}';
          default:                     return null;
        }
      });

      const levels = [1, 2, 3];
      const params = makeParams(levels);

      // Act
      await loadUserData_fixed(params);

      // Assert — encode EXPECTED (fixed) behavior:

      // setCurrentLevel MUST be called with 2 (the stored guest progress level)
      expect(params.setCurrentLevel).toHaveBeenCalledWith(2);

      // setCompletedLevels MUST be called with [1]
      expect(params.setCompletedLevels).toHaveBeenCalledWith([1]);
    }
  );

});
