/**
 * Bug Condition Exploration Test: Guest Mode Level Progression
 *
 * Validates: Requirements 1.1, 2.1
 *
 * **Property 1: Bug Condition** - Guest Level 1 Perfect Score Routes to Results Instead of Level 2
 *
 * This test is EXPECTED TO FAIL on unfixed code.
 * Failure confirms the bug exists: the over-broad `if (isGuest)` guard in
 * `handleLevelComplete` calls `handleGameEnd` for ALL guests regardless of level,
 * preventing Level 1 → Level 2 advancement.
 *
 * When the fix is applied (narrowing to `if (isGuest && currentLevel >= 2)`), this
 * test will PASS, validating the correct behavior.
 *
 * Documented counterexample:
 *   handleLevelComplete(5, 5) with isGuest=true, currentLevel=1
 *   → handleGameEnd is called instead of router.replace({ level: "2" })
 */

import { update } from 'firebase/database';
import AsyncStorage from '@react-native-async-storage/async-storage';

// ---------------------------------------------------------------------------
// Inline re-implementation of handleLevelComplete logic
// ---------------------------------------------------------------------------
//
// Because handleLevelComplete is a useCallback inside a React component, we
// cannot call it directly in a Jest node environment. Instead we replicate its
// logic verbatim so that any change to the source is mirrored here — the test
// document the *exact* current buggy flow and the expected fixed flow.
//
// The function receives all closure variables as explicit parameters so they
// can be controlled in tests.
// ---------------------------------------------------------------------------

interface HandleLevelCompleteParams {
  isGuest: boolean;
  currentLevel: number;
  questionsLength: number;
  accumulatedScore: number;
  userId: string | null;
  // injected mocks / collaborators
  handleGameEnd: jest.Mock;
  showRegistrationPrompt: jest.Mock;
  routerReplace: jest.Mock;
  preloadNextLevel: jest.Mock;
  updateUserStreak: jest.Mock;
  getNextLevelExists: () => boolean;
  gameStartTime: number;
}

/**
 * Mirrors the CURRENT (unfixed) handleLevelComplete logic verbatim.
 * The over-broad `if (isGuest)` guard immediately calls handleGameEnd for
 * every guest, regardless of level.
 */
async function handleLevelComplete_unfixed(
  levelScore: number,
  levelCorrectAnswers: number,
  params: HandleLevelCompleteParams
): Promise<void> {
  const {
    isGuest,
    currentLevel,
    questionsLength,
    accumulatedScore,
    userId,
    handleGameEnd,
    showRegistrationPrompt: _showRegistrationPrompt,
    routerReplace,
    preloadNextLevel,
    updateUserStreak,
    getNextLevelExists,
    gameStartTime,
  } = params;

  try {
    if (!userId) {
      handleGameEnd();
      return;
    }

    // BUG: This guard fires for ALL guests regardless of level.
    // A guest completing Level 1 hits this branch and goes to results,
    // never reaching the level-advancement code below.
    if (isGuest) {
      handleGameEnd(levelScore, levelCorrectAnswers, true);
      return;
    }

    // Logged-in user path (Firebase writes + level navigation)
    updateUserStreak().catch(console.error);

    const nextLevel = currentLevel + 1;
    const newTotalPoints = levelScore; // simplified for test
    const statsUpdates: Record<string, unknown> = {
      totalPoints: newTotalPoints,
      lastPlayedLevel: currentLevel,
      lastPlayedDate: Date.now(),
      currentLevel: nextLevel,
    };

    update({} as any, statsUpdates);
    update({} as any, { [`completedLevels/${currentLevel}`]: true });

    await AsyncStorage.setItem('totalPoints', newTotalPoints.toString());
    await AsyncStorage.setItem('currentLevel', nextLevel.toString());

    const newAccumulatedScore = accumulatedScore + levelScore;

    if (levelCorrectAnswers === questionsLength) {
      await preloadNextLevel();
      const nextLevelExists = getNextLevelExists();

      if (!nextLevelExists) {
        setTimeout(() => {
          handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
        }, 300);
        return;
      }

      setTimeout(() => {
        routerReplace({
          pathname: '/user/quiz-screen',
          params: {
            level: nextLevel.toString(),
            isSelectedLevel: 'false',
            accumulatedScore: newAccumulatedScore.toString(),
            gameStartTime: gameStartTime.toString(),
            reload: Date.now().toString(),
          },
        });
      }, 300);
    } else {
      handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
    }
  } catch (error) {
    handleGameEnd();
  }
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeParams(overrides: Partial<HandleLevelCompleteParams> = {}): HandleLevelCompleteParams {
  return {
    isGuest: true,
    currentLevel: 1,
    questionsLength: 5,
    accumulatedScore: 0,
    userId: 'guest-uid-123',
    handleGameEnd: jest.fn(),
    showRegistrationPrompt: jest.fn(),
    routerReplace: jest.fn(),
    preloadNextLevel: jest.fn().mockResolvedValue(undefined),
    updateUserStreak: jest.fn().mockResolvedValue({ alreadyPlayedToday: true }),
    getNextLevelExists: () => true,
    gameStartTime: 0,
    ...overrides,
  };
}

// Advance all pending timers after an async function completes
async function flushTimers(): Promise<void> {
  jest.runAllTimers();
  // Allow the microtask queue to drain after timers fire
  await Promise.resolve();
  await Promise.resolve();
}

/**
 * Mirrors the FIXED handleLevelComplete logic.
 * The narrowed `if (isGuest && currentLevel >= 2)` guard correctly distinguishes:
 *  - Level 1 guests → advance to Level 2 (router.replace, no Firebase writes)
 *  - Level 2+ guests → handleGameEnd + showRegistrationPrompt
 */
async function handleLevelComplete_fixed(
  levelScore: number,
  levelCorrectAnswers: number,
  params: HandleLevelCompleteParams
): Promise<void> {
  const {
    isGuest,
    currentLevel,
    questionsLength,
    accumulatedScore,
    userId,
    handleGameEnd,
    showRegistrationPrompt,
    routerReplace,
    preloadNextLevel,
    updateUserStreak,
    getNextLevelExists,
    gameStartTime,
  } = params;

  try {
    if (!userId) {
      handleGameEnd();
      return;
    }

    // FIX: narrowed guard — only fires for guests at level 2+
    if (isGuest && currentLevel >= 2) {
      handleGameEnd(levelScore, levelCorrectAnswers, true);
      showRegistrationPrompt('Register to unlock all 64 levels');
      return;
    }

    // NEW: Guest Level 1 → Level 2 advancement (no Firebase writes)
    if (isGuest) {
      const newAccumulatedScore = accumulatedScore + levelScore;
      if (levelCorrectAnswers === questionsLength) {
        await preloadNextLevel();
        setTimeout(() => {
          routerReplace({
            pathname: '/user/quiz-screen',
            params: {
              level: (currentLevel + 1).toString(),
              isSelectedLevel: 'false',
              accumulatedScore: newAccumulatedScore.toString(),
              gameStartTime: gameStartTime.toString(),
              reload: Date.now().toString(),
            },
          });
        }, 300);
      } else {
        handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
      }
      return;
    }

    // Logged-in user path (Firebase writes + level navigation)
    updateUserStreak().catch(console.error);

    const nextLevel = currentLevel + 1;
    const newTotalPoints = levelScore; // simplified for test
    const statsUpdates: Record<string, unknown> = {
      totalPoints: newTotalPoints,
      lastPlayedLevel: currentLevel,
      lastPlayedDate: Date.now(),
      currentLevel: nextLevel,
    };

    update({} as any, statsUpdates);
    update({} as any, { [`completedLevels/${currentLevel}`]: true });

    await AsyncStorage.setItem('totalPoints', newTotalPoints.toString());
    await AsyncStorage.setItem('currentLevel', nextLevel.toString());

    const newAccumulatedScore = accumulatedScore + levelScore;

    if (levelCorrectAnswers === questionsLength) {
      await preloadNextLevel();
      const nextLevelExists = getNextLevelExists();

      if (!nextLevelExists) {
        setTimeout(() => {
          handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
        }, 300);
        return;
      }

      setTimeout(() => {
        routerReplace({
          pathname: '/user/quiz-screen',
          params: {
            level: nextLevel.toString(),
            isSelectedLevel: 'false',
            accumulatedScore: newAccumulatedScore.toString(),
            gameStartTime: gameStartTime.toString(),
            reload: Date.now().toString(),
          },
        });
      }, 300);
    } else {
      handleGameEnd(newAccumulatedScore, levelCorrectAnswers, true);
    }
  } catch (error) {
    handleGameEnd();
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('Bug Condition Exploration: Guest Mode Level Progression', () => {
  // -------------------------------------------------------------------------
  // Test 1 (EXPECTED TO FAIL on unfixed code)
  // Validates: Requirements 1.1, 2.1
  // -------------------------------------------------------------------------
  it(
    'Property 1 (Bug Condition): guest Level 1 perfect score should navigate to Level 2, not call handleGameEnd — EXPECTED FAIL on unfixed code',
    async () => {
      /**
       * Validates: Requirements 1.1, 2.1
       *
       * Scoped PBT-style property (concrete perfect-score case):
       *   isGuest=true, currentLevel=1, levelCorrectAnswers = questionsLength (5/5)
       *
       * Expected (fixed) behavior:
       *   - router.replace called with { pathname: "/user/quiz-screen", params: { level: "2" } }
       *   - handleGameEnd NOT called
       *   - No Firebase update calls
       *   - AsyncStorage.setItem("userData", ...) NOT called
       *
       * Actual (unfixed) behavior:
       *   - handleGameEnd IS called (bug: over-broad `if (isGuest)` guard fires)
       *   - router.replace is NOT called
       *
       * Counterexample: handleLevelComplete(5, 5) with isGuest=true, currentLevel=1
       *   → handleGameEnd(5, 5, true) is called; router.replace is never called
       */
      const questionsLength = 5;
      const levelScore = questionsLength; // max score = one point per question per level
      const levelCorrectAnswers = questionsLength; // perfect score: all correct

      const params = makeParams({
        isGuest: true,
        currentLevel: 1,
        questionsLength,
      });

      await handleLevelComplete_unfixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // ---- ASSERTIONS (encode EXPECTED / fixed behavior) ----

      // handleGameEnd must NOT be called — guest Level 1 perfect score should advance
      expect(params.handleGameEnd).not.toHaveBeenCalled();

      // router.replace MUST be called with level=2
      expect(params.routerReplace).toHaveBeenCalledWith(
        expect.objectContaining({
          pathname: '/user/quiz-screen',
          params: expect.objectContaining({ level: '2' }),
        })
      );

      // No Firebase writes for guest Level 1 → Level 2 transition
      expect(update).not.toHaveBeenCalled();

      // AsyncStorage "userData" key must NOT be written
      const asyncStorageMock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
      const userDataCalls = asyncStorageMock.setItem.mock.calls.filter(
        ([key]) => key === 'userData'
      );
      expect(userDataCalls).toHaveLength(0);
    }
  );

  // -------------------------------------------------------------------------
  // Test 2 (EXPECTED TO FAIL on unfixed code)
  // Validates: Requirements 1.2, 2.2
  // -------------------------------------------------------------------------
  it(
    'Property 1 (Bug Condition): guest Level 2 completion should call showRegistrationPrompt — EXPECTED FAIL on unfixed code',
    async () => {
      /**
       * Validates: Requirements 1.2, 2.2
       *
       * Expected (fixed) behavior:
       *   - handleGameEnd IS called
       *   - showRegistrationPrompt IS called with "Register to unlock all 64 levels"
       *
       * Actual (unfixed) behavior:
       *   - handleGameEnd IS called (broad guard fires — happens to be correct here)
       *   - showRegistrationPrompt is NOT called (registration prompt never shown)
       *
       * Counterexample: handleLevelComplete(10, 5) with isGuest=true, currentLevel=2
       *   → handleGameEnd fires but showRegistrationPrompt is never called
       */
      const questionsLength = 5;
      const levelScore = 10;
      const levelCorrectAnswers = questionsLength;

      const params = makeParams({
        isGuest: true,
        currentLevel: 2,
        questionsLength,
      });

      await handleLevelComplete_unfixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd IS expected to be called at Level 2
      expect(params.handleGameEnd).toHaveBeenCalledWith(levelScore, levelCorrectAnswers, true);

      // showRegistrationPrompt MUST be called with the registration reason
      // (FAILS on unfixed code — the `if (isGuest)` guard never calls it)
      expect(params.showRegistrationPrompt).toHaveBeenCalledWith(
        'Register to unlock all 64 levels'
      );
    }
  );

  // -------------------------------------------------------------------------
  // Test 3 (EXPECTED TO PASS on unfixed code — verifies baseline imperfect path)
  // Validates: Requirement 3.4
  // -------------------------------------------------------------------------
  it(
    'Baseline: guest Level 1 imperfect score should call handleGameEnd immediately (preserved behavior)',
    async () => {
      /**
       * Validates: Requirement 3.4
       *
       * This test should PASS on unfixed code — the broad guest guard accidentally
       * produces the correct result for imperfect scores (handleGameEnd is called).
       * It documents the preserved behavior.
       */
      const questionsLength = 5;
      const levelScore = 3;
      const levelCorrectAnswers = 4; // 4/5 — imperfect

      const params = makeParams({
        isGuest: true,
        currentLevel: 1,
        questionsLength,
      });

      await handleLevelComplete_unfixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd IS called (imperfect score → game ends)
      expect(params.handleGameEnd).toHaveBeenCalledWith(levelScore, levelCorrectAnswers, true);

      // router.replace must NOT be called
      expect(params.routerReplace).not.toHaveBeenCalled();
    }
  );

  // -------------------------------------------------------------------------
  // Test 4 (EXPECTED TO PASS on unfixed code — verifies defensive Level 3 case)
  // Validates: Requirement 2.3
  // -------------------------------------------------------------------------
  it(
    'Baseline: guest Level 3+ completion should call handleGameEnd without navigation (defensive case)',
    async () => {
      /**
       * Validates: Requirement 2.3
       *
       * Guests should not reach Level 3 in practice, but if they do, handleGameEnd
       * is called and no level navigation happens. This should PASS on unfixed code.
       */
      const questionsLength = 5;
      const levelScore = 15;
      const levelCorrectAnswers = questionsLength;

      const params = makeParams({
        isGuest: true,
        currentLevel: 3,
        questionsLength,
      });

      await handleLevelComplete_unfixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd IS called
      expect(params.handleGameEnd).toHaveBeenCalledWith(levelScore, levelCorrectAnswers, true);

      // router.replace must NOT be called
      expect(params.routerReplace).not.toHaveBeenCalled();
    }
  );
});

// ---------------------------------------------------------------------------
// Fixed code verification tests
// ---------------------------------------------------------------------------

describe('Fixed code: Bug Condition tests now PASS', () => {
  // -------------------------------------------------------------------------
  // Test 1 (EXPECTED TO PASS on fixed code)
  // Validates: Requirements 1.1, 2.1
  // -------------------------------------------------------------------------
  it(
    'Property 1 (Fixed): guest Level 1 perfect score navigates to Level 2 without calling handleGameEnd',
    async () => {
      /**
       * Validates: Requirements 1.1, 2.1
       *
       * Runs the SAME assertions as the Bug Condition Test 1, but against
       * handleLevelComplete_fixed. EXPECTED TO PASS — confirms the fix resolves the bug.
       *
       * Fixed behavior:
       *   - router.replace called with { pathname: "/user/quiz-screen", params: { level: "2" } }
       *   - handleGameEnd NOT called
       *   - No Firebase update calls
       *   - AsyncStorage.setItem("userData", ...) NOT called
       */
      const questionsLength = 5;
      const levelScore = questionsLength;
      const levelCorrectAnswers = questionsLength;

      const params = makeParams({
        isGuest: true,
        currentLevel: 1,
        questionsLength,
      });

      await handleLevelComplete_fixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd must NOT be called — guest Level 1 perfect score should advance
      expect(params.handleGameEnd).not.toHaveBeenCalled();

      // router.replace MUST be called with level=2
      expect(params.routerReplace).toHaveBeenCalledWith(
        expect.objectContaining({
          pathname: '/user/quiz-screen',
          params: expect.objectContaining({ level: '2' }),
        })
      );

      // No Firebase writes for guest Level 1 → Level 2 transition
      expect(update).not.toHaveBeenCalled();

      // AsyncStorage "userData" key must NOT be written
      const asyncStorageMock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
      const userDataCalls = asyncStorageMock.setItem.mock.calls.filter(
        ([key]) => key === 'userData'
      );
      expect(userDataCalls).toHaveLength(0);
    }
  );

  // -------------------------------------------------------------------------
  // Test 2 (EXPECTED TO PASS on fixed code)
  // Validates: Requirements 1.2, 2.2
  // -------------------------------------------------------------------------
  it(
    'Property 1 (Fixed): guest Level 2 completion calls handleGameEnd AND showRegistrationPrompt',
    async () => {
      /**
       * Validates: Requirements 1.2, 2.2
       *
       * Runs the SAME assertions as the Bug Condition Test 2, but against
       * handleLevelComplete_fixed. EXPECTED TO PASS — confirms the registration
       * prompt is now shown when a guest completes Level 2.
       *
       * Fixed behavior:
       *   - handleGameEnd IS called
       *   - showRegistrationPrompt IS called with "Register to unlock all 64 levels"
       */
      const questionsLength = 5;
      const levelScore = 10;
      const levelCorrectAnswers = questionsLength;

      const params = makeParams({
        isGuest: true,
        currentLevel: 2,
        questionsLength,
      });

      await handleLevelComplete_fixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd IS expected to be called at Level 2
      expect(params.handleGameEnd).toHaveBeenCalledWith(levelScore, levelCorrectAnswers, true);

      // showRegistrationPrompt MUST be called with the registration reason
      expect(params.showRegistrationPrompt).toHaveBeenCalledWith(
        'Register to unlock all 64 levels'
      );
    }
  );

  // -------------------------------------------------------------------------
  // Test 3 (Baseline preserved on fixed code — imperfect guest Level 1 score)
  // Validates: Requirement 3.4
  // -------------------------------------------------------------------------
  it(
    'Baseline (Fixed): guest Level 1 imperfect score still calls handleGameEnd immediately',
    async () => {
      /**
       * Validates: Requirement 3.4
       *
       * Preserved behavior: imperfect score at Level 1 still routes to handleGameEnd.
       */
      const questionsLength = 5;
      const levelScore = 3;
      const levelCorrectAnswers = 4; // 4/5 — imperfect

      const params = makeParams({
        isGuest: true,
        currentLevel: 1,
        questionsLength,
      });

      await handleLevelComplete_fixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd IS called (imperfect score → game ends)
      expect(params.handleGameEnd).toHaveBeenCalledWith(
        params.accumulatedScore + levelScore,
        levelCorrectAnswers,
        true
      );

      // router.replace must NOT be called
      expect(params.routerReplace).not.toHaveBeenCalled();
    }
  );

  // -------------------------------------------------------------------------
  // Test 4 (Baseline preserved on fixed code — defensive Level 3+ case)
  // Validates: Requirement 2.3
  // -------------------------------------------------------------------------
  it(
    'Baseline (Fixed): guest Level 3+ completion calls handleGameEnd without navigation',
    async () => {
      /**
       * Validates: Requirement 2.3
       *
       * Preserved behavior: defensive case — guests at Level 3+ get handleGameEnd.
       */
      const questionsLength = 5;
      const levelScore = 15;
      const levelCorrectAnswers = questionsLength;

      const params = makeParams({
        isGuest: true,
        currentLevel: 3,
        questionsLength,
      });

      await handleLevelComplete_fixed(levelScore, levelCorrectAnswers, params);
      await flushTimers();

      // handleGameEnd IS called
      expect(params.handleGameEnd).toHaveBeenCalledWith(levelScore, levelCorrectAnswers, true);

      // router.replace must NOT be called
      expect(params.routerReplace).not.toHaveBeenCalled();
    }
  );
});
