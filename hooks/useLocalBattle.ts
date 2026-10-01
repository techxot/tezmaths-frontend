/**
 * useLocalBattle — React hook for client-side bot battles
 *
 * Provides the same state shape (RoomData) that the battle screen already consumes,
 * but driven entirely by the LocalBattleEngine in memory — zero Firebase I/O during gameplay.
 *
 * Validates: Requirements 1.1, 1.2, 1.3, 3.1, 3.4, 8.1
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LocalBattleEngine,
  BattleState,
  BotBattleConfig,
  AnswerResult,
  PlayerData,
  PlayerResult,
  Question,
} from '../utils/localBattleEngine';
import { ComputerOpponentScheduler } from '../utils/computerOpponentScheduler';
import { getQuestions } from '../utils/quizQuestionProvider';

// ─── Public Interface ─────────────────────────────────────────────────────────

export interface UseLocalBattleReturn {
  battleState: BattleState | null;
  currentQuestion: Question | null;
  submitAnswer: (answer: string) => AnswerResult;
  endBattle: () => PlayerResult[];
  isLoading: boolean;
}

export interface UseLocalBattleConfig {
  hostPlayer: PlayerData;
  enabled?: boolean;
  roomId?: string;
}

// ─── Hook Implementation ──────────────────────────────────────────────────────

/**
 * Hook that orchestrates a full bot battle using LocalBattleEngine,
 * ComputerOpponentScheduler, and QuizQuestionProvider.
 *
 * On mount:
 *  1. Fetch questions via QuizQuestionProvider
 *  2. Generate computer identity via ComputerOpponentScheduler
 *  3. Initialize the engine with config
 *  4. Start the question timer
 *  5. Schedule the first computer answer
 *
 * On each state change:
 *  - If currentWinner becomes non-null, handle winner detected (pause + transition)
 *  - If currentQuestion changes (new question), schedule new computer answer
 *
 * On unmount:
 *  - Cleanup engine and scheduler (clear all timeouts)
 */
export function useLocalBattle(config: UseLocalBattleConfig): UseLocalBattleReturn {
  const { hostPlayer, enabled = true, roomId } = config;

  // ─── State ────────────────────────────────────────────────────────────────
  const [battleState, setBattleState] = useState<BattleState | null>(null);
  const [currentQuestion, setCurrentQuestion] = useState<Question | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // ─── Refs (stable across renders) ─────────────────────────────────────────
  const engineRef = useRef<LocalBattleEngine | null>(null);
  const schedulerRef = useRef<ComputerOpponentScheduler | null>(null);
  const initializedRef = useRef(false);
  const currentRoomIdRef = useRef<string | undefined>(undefined);
  const prevQuestionIndexRef = useRef<number>(-1);
  const prevWinnerRef = useRef<string | null>(null);

  // ─── Submit answer callback ───────────────────────────────────────────────
  const submitAnswer = useCallback((answer: string): AnswerResult => {
    if (!engineRef.current) {
      return { accepted: false, isCorrect: false, isFirstCorrect: false, pointsAwarded: 0 };
    }
    return engineRef.current.submitPlayerAnswer(answer);
  }, []);

  // ─── End battle callback (for early exit) ─────────────────────────────────
  const endBattle = useCallback((): PlayerResult[] => {
    if (!engineRef.current) {
      return [];
    }
    return engineRef.current.endBattle();
  }, []);

  // ─── Initialization effect ────────────────────────────────────────────────
  useEffect(() => {
    if (!enabled) return;

    if (roomId && roomId !== currentRoomIdRef.current) {
      currentRoomIdRef.current = roomId;
      initializedRef.current = false;
      prevQuestionIndexRef.current = -1;
      prevWinnerRef.current = null;
      if (engineRef.current) {
        engineRef.current.cleanup();
        engineRef.current = null;
      }
      if (schedulerRef.current) {
        schedulerRef.current.cleanup();
        schedulerRef.current = null;
      }
    }

    if (initializedRef.current) return;
    initializedRef.current = true;

    let cancelled = false;

    const initBattle = async () => {
      try {
        // 1. Create engine and scheduler
        const engine = new LocalBattleEngine();
        const scheduler = new ComputerOpponentScheduler(
          (answer: string, isCorrect: boolean) => {
            engine.handleComputerAnswer(answer, isCorrect);
          },
          () => engine.getState().status
        );

        engineRef.current = engine;
        schedulerRef.current = scheduler;

        // 2. Fetch questions
        const questions = await getQuestions();

        if (cancelled) return;

        // 3. Generate computer identity
        const identity = scheduler.generateIdentity();
        const computerPlayer: PlayerData = {
          name: identity.name,
          username: identity.name,
          avatar: identity.avatar,
          userId: identity.userId,
          connected: true,
          isHost: false,
          isComputer: true,
        };

        // 4. Build config and initialize battle
        const battleConfig: BotBattleConfig = {
          hostPlayer,
          computerPlayer,
          questions,
        };

        const initialState = engine.initBattle(battleConfig);

        // 5. Subscribe to state changes for React re-renders
        engine.subscribe((state: BattleState) => {
          if (cancelled) return;
          setBattleState(state);
          setCurrentQuestion(engine.getCurrentQuestion());
        });

        // 6. Set initial state
        setBattleState(initialState);
        setCurrentQuestion(engine.getCurrentQuestion());
        setIsLoading(false);

        // 7. Start the question timer
        engine.startQuestionTimer();

        // 8. Schedule first computer answer
        const firstQuestion = engine.getCurrentQuestion();
        if (firstQuestion) {
          scheduler.scheduleAnswer(firstQuestion, 0);
        }
      } catch (error) {
        console.error('[useLocalBattle] Failed to initialize battle:', error);
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    initBattle();

    // Cleanup on unmount
    return () => {
      cancelled = true;
      initializedRef.current = false;
      if (engineRef.current) {
        engineRef.current.cleanup();
        engineRef.current = null;
      }
      if (schedulerRef.current) {
        schedulerRef.current.cleanup();
        schedulerRef.current = null;
      }
    };
  }, [enabled, roomId]);

  // ─── React to state changes: winner detection & question advance ──────────
  useEffect(() => {
    if (!battleState || !engineRef.current || !schedulerRef.current) return;

    const engine = engineRef.current;
    const scheduler = schedulerRef.current;

    // Winner detected: trigger the winner display + transition flow
    if (battleState.currentWinner !== null && prevWinnerRef.current === null) {
      engine.handleWinnerDetected();
    }
    prevWinnerRef.current = battleState.currentWinner;

    // Question advanced: schedule new computer answer
    if (battleState.currentQuestion !== prevQuestionIndexRef.current) {
      // Clear pending answer from previous question
      scheduler.clearPendingAnswer();

      // Schedule new answer for the new question (skip first question — already handled in init)
      if (prevQuestionIndexRef.current !== -1) {
        const question = engine.getCurrentQuestion();
        if (question && battleState.status === 'playing') {
          scheduler.scheduleAnswer(question, battleState.currentQuestion);
        }
      }
      prevQuestionIndexRef.current = battleState.currentQuestion;
    }
  }, [battleState]);

  return {
    battleState,
    currentQuestion,
    submitAnswer,
    endBattle,
    isLoading,
  };
}

export default useLocalBattle;
