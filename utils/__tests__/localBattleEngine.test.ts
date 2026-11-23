/**
 * Unit tests for LocalBattleEngine — Task 1.1
 * Tests initBattle, subscribe, getState, and cleanup methods.
 */

import { LocalBattleEngine, BotBattleConfig, BattleState, PlayerData, Question } from '../localBattleEngine';

// ─── Test Helpers ───────────────────────────────────────────────────────────

function createTestHostPlayer(): PlayerData {
  return {
    name: 'TestPlayer',
    username: 'testplayer',
    avatar: 2,
    userId: 'user_abc123',
    connected: true,
    isHost: true,
  };
}

function createTestComputerPlayer(): PlayerData {
  return {
    name: 'Arjun',
    username: 'Arjun',
    avatar: 3,
    userId: 'cpu_xyz789',
    connected: true,
    isHost: false,
    isComputer: true,
  };
}

function createTestQuestions(count = 25): Question[] {
  return Array.from({ length: count }, (_, i) => ({
    question: `${i + 1} + ${i + 2}`,
    correctAnswer: `${(i + 1) + (i + 2)}`,
    timeLimit: 15,
    points: 4,
    level: Math.min(Math.floor(i / 5) + 1, 5),
  }));
}

function createTestConfig(): BotBattleConfig {
  return {
    hostPlayer: createTestHostPlayer(),
    computerPlayer: createTestComputerPlayer(),
    questions: createTestQuestions(),
  };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('LocalBattleEngine', () => {
  let engine: LocalBattleEngine;

  beforeEach(() => {
    engine = new LocalBattleEngine();
  });

  afterEach(() => {
    engine.cleanup();
  });

  describe('initBattle', () => {
    it('should create a BattleState with all required fields', () => {
      const config = createTestConfig();
      const state = engine.initBattle(config);

      // Room metadata
      expect(state.status).toBe('playing');
      expect(state.hostId).toBe(config.hostPlayer.userId);

      // Question progression
      expect(state.currentQuestion).toBe(0);
      expect(state.totalQuestions).toBe(25);
      expect(state.questionTimeLimit).toBe(15);
      expect(typeof state.questionStartedAt).toBe('number');
      expect(state.questionStartedAt).toBeGreaterThan(0);
      expect(state.questionTransition).toBe(false);
      expect(state.nextQuestionStartTime).toBeNull();
      expect(state.currentWinner).toBeNull();
      expect(state.currentLevel).toBe(1);

      // Players
      expect(Object.keys(state.players)).toHaveLength(2);

      const hostPlayer = state.players[config.hostPlayer.userId];
      expect(hostPlayer).toBeDefined();
      expect(hostPlayer.name).toBe('TestPlayer');
      expect(hostPlayer.username).toBe('testplayer');
      expect(hostPlayer.avatar).toBe(2);
      expect(hostPlayer.userId).toBe('user_abc123');
      expect(hostPlayer.score).toBe(0);
      expect(hostPlayer.answer).toBe('');
      expect(hostPlayer.winner).toBe(false);
      expect(hostPlayer.consecutiveCorrect).toBe(0);
      expect(hostPlayer.connected).toBe(true);
      expect(hostPlayer.isHost).toBe(true);

      const cpuPlayer = state.players[config.computerPlayer.userId];
      expect(cpuPlayer).toBeDefined();
      expect(cpuPlayer.name).toBe('Arjun');
      expect(cpuPlayer.username).toBe('Arjun');
      expect(cpuPlayer.avatar).toBe(3);
      expect(cpuPlayer.userId).toBe('cpu_xyz789');
      expect(cpuPlayer.score).toBe(0);
      expect(cpuPlayer.answer).toBe('');
      expect(cpuPlayer.winner).toBe(false);
      expect(cpuPlayer.consecutiveCorrect).toBe(0);
      expect(cpuPlayer.connected).toBe(true);
      expect(cpuPlayer.isHost).toBe(false);
      expect(cpuPlayer.isComputer).toBe(true);

      // End state
      expect(state.gameEndReason).toBeNull();
      expect(state.results).toBeNull();
      expect(state.finishedAt).toBeNull();
    });

    it('should set questionStartedAt to approximately Date.now()', () => {
      const before = Date.now();
      const state = engine.initBattle(createTestConfig());
      const after = Date.now();

      expect(state.questionStartedAt).toBeGreaterThanOrEqual(before);
      expect(state.questionStartedAt).toBeLessThanOrEqual(after);
    });

    it('should throw if opponent does not have cpu_ prefix or isComputer flag', () => {
      const config = createTestConfig();
      config.computerPlayer.userId = 'human_player_123';
      config.computerPlayer.isComputer = undefined;

      expect(() => engine.initBattle(config)).toThrow(
        'LocalBattleEngine can only be used with computer opponents'
      );
    });

    it('should accept opponent with cpu_ prefix even without isComputer flag', () => {
      const config = createTestConfig();
      config.computerPlayer.isComputer = undefined;
      // userId still has cpu_ prefix

      expect(() => engine.initBattle(config)).not.toThrow();
    });

    it('should accept opponent with isComputer: true even without cpu_ prefix', () => {
      const config = createTestConfig();
      config.computerPlayer.userId = 'bot_opponent_1';
      config.computerPlayer.isComputer = true;

      expect(() => engine.initBattle(config)).not.toThrow();
      const state = engine.getState();
      expect(state.players['bot_opponent_1'].isComputer).toBe(true);
    });
  });

  describe('getState', () => {
    it('should throw if battle not initialized', () => {
      expect(() => engine.getState()).toThrow('Battle not initialized');
    });

    it('should return the current state after initialization', () => {
      const config = createTestConfig();
      const initState = engine.initBattle(config);
      const getResult = engine.getState();

      expect(getResult).toEqual(initState);
    });
  });

  describe('subscribe', () => {
    it('should notify listener when battle is initialized', () => {
      const listener = jest.fn();
      engine.subscribe(listener);

      engine.initBattle(createTestConfig());

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'playing' })
      );
    });

    it('should support multiple listeners', () => {
      const listener1 = jest.fn();
      const listener2 = jest.fn();
      engine.subscribe(listener1);
      engine.subscribe(listener2);

      engine.initBattle(createTestConfig());

      expect(listener1).toHaveBeenCalledTimes(1);
      expect(listener2).toHaveBeenCalledTimes(1);
    });

    it('should return an unsubscribe function that removes the listener', () => {
      const listener = jest.fn();
      const unsubscribe = engine.subscribe(listener);

      engine.initBattle(createTestConfig());
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();

      // Re-initializing should not trigger unsubscribed listener
      engine.cleanup();
      engine = new LocalBattleEngine();
      engine.initBattle(createTestConfig());
      // Listener was removed, should still be 1
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('should not call unsubscribed listeners', () => {
      const listener1 = jest.fn();
      const listener2 = jest.fn();
      const unsub1 = engine.subscribe(listener1);
      engine.subscribe(listener2);

      unsub1();
      engine.initBattle(createTestConfig());

      expect(listener1).not.toHaveBeenCalled();
      expect(listener2).toHaveBeenCalledTimes(1);
    });
  });

  describe('cleanup', () => {
    it('should clear all listeners', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      engine.initBattle(createTestConfig());

      // Listener was called once on init
      expect(listener).toHaveBeenCalledTimes(1);

      engine.cleanup();

      // After cleanup, getState should throw
      expect(() => engine.getState()).toThrow('Battle not initialized');
    });

    it('should clear registered timeouts', () => {
      engine.initBattle(createTestConfig());

      const timeoutId = setTimeout(() => {}, 10000);
      engine.registerTimeout(timeoutId);

      // Cleanup should clear the timeout
      engine.cleanup();
      // If timeout was cleared, this test passes without hanging
    });

    it('should reset state to null', () => {
      engine.initBattle(createTestConfig());
      expect(engine.getState()).toBeDefined();

      engine.cleanup();
      expect(() => engine.getState()).toThrow('Battle not initialized');
    });
  });

  describe('endBattle', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      engine.initBattle(createTestConfig());
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should set status to finished', () => {
      engine.endBattle();
      expect(engine.getState().status).toBe('finished');
    });

    it('should set finishedAt to approximately Date.now()', () => {
      const before = Date.now();
      engine.endBattle();
      const after = Date.now();
      const state = engine.getState();
      expect(state.finishedAt).toBeGreaterThanOrEqual(before);
      expect(state.finishedAt).toBeLessThanOrEqual(after);
    });

    it('should set gameEndReason to completed', () => {
      engine.endBattle();
      expect(engine.getState().gameEndReason).toBe('completed');
    });

    it('should return results sorted by score descending', () => {
      // Give computer a higher score
      const state = engine.getState();
      state.players['cpu_xyz789'].score = 20;
      state.players['user_abc123'].score = 8;

      const results = engine.endBattle();
      expect(results[0].userId).toBe('cpu_xyz789');
      expect(results[0].score).toBe(20);
      expect(results[1].userId).toBe('user_abc123');
      expect(results[1].score).toBe(8);
    });

    it('should set first player as winner with placement 1', () => {
      const state = engine.getState();
      state.players['user_abc123'].score = 16;
      state.players['cpu_xyz789'].score = 8;

      const results = engine.endBattle();
      expect(results[0].isWinner).toBe(true);
      expect(results[0].placement).toBe(1);
      expect(results[0].userId).toBe('user_abc123');
    });

    it('should set second player as non-winner with placement 2', () => {
      const state = engine.getState();
      state.players['user_abc123'].score = 16;
      state.players['cpu_xyz789'].score = 8;

      const results = engine.endBattle();
      expect(results[1].isWinner).toBe(false);
      expect(results[1].placement).toBe(2);
      expect(results[1].userId).toBe('cpu_xyz789');
    });

    it('should set results on BattleState', () => {
      engine.endBattle();
      const state = engine.getState();
      expect(state.results).not.toBeNull();
      expect(state.results).toHaveLength(2);
    });

    it('should produce PlayerResult objects with all required fields', () => {
      const state = engine.getState();
      state.players['user_abc123'].score = 12;

      const results = engine.endBattle();
      const winner = results[0];
      expect(winner).toHaveProperty('userId');
      expect(winner).toHaveProperty('username');
      expect(winner).toHaveProperty('score');
      expect(winner).toHaveProperty('avatar');
      expect(winner).toHaveProperty('finalScore');
      expect(winner).toHaveProperty('isWinner');
      expect(winner).toHaveProperty('placement');
    });

    it('should set finalScore equal to score', () => {
      const state = engine.getState();
      state.players['user_abc123'].score = 12;
      state.players['cpu_xyz789'].score = 4;

      const results = engine.endBattle();
      expect(results[0].finalScore).toBe(12);
      expect(results[1].finalScore).toBe(4);
    });

    it('should populate username and avatar from player state', () => {
      const results = engine.endBattle();
      const hostResult = results.find(r => r.userId === 'user_abc123');
      expect(hostResult!.username).toBe('testplayer');
      expect(hostResult!.avatar).toBe(2);

      const cpuResult = results.find(r => r.userId === 'cpu_xyz789');
      expect(cpuResult!.username).toBe('Arjun');
      expect(cpuResult!.avatar).toBe(3);
    });

    it('should clear the question timer', () => {
      engine.startQuestionTimer();
      const handleTimeSpy = jest.spyOn(engine, 'handleTimeExpiry');

      engine.endBattle();

      // Timer should not fire even after waiting its full duration
      jest.advanceTimersByTime(20000);
      expect(handleTimeSpy).not.toHaveBeenCalled();
    });

    it('should notify listeners', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.endBattle();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'finished', gameEndReason: 'completed' })
      );
    });

    it('should handle tied scores (first sorted player still gets winner)', () => {
      // Both players have same score
      const state = engine.getState();
      state.players['user_abc123'].score = 12;
      state.players['cpu_xyz789'].score = 12;

      const results = engine.endBattle();
      expect(results[0].isWinner).toBe(true);
      expect(results[0].placement).toBe(1);
      expect(results[1].isWinner).toBe(false);
      expect(results[1].placement).toBe(2);
    });

    it('should throw if battle not initialized', () => {
      engine.cleanup();
      engine = new LocalBattleEngine();
      expect(() => engine.endBattle()).toThrow('Battle not initialized');
    });
  });

  describe('submitPlayerAnswer', () => {
    beforeEach(() => {
      engine.initBattle(createTestConfig());
    });

    it('should return accepted: false when currentWinner is already set', () => {
      // First, submit a correct answer to set a winner
      const result1 = engine.submitPlayerAnswer('3'); // correct for "1 + 2"
      expect(result1.accepted).toBe(true);

      // Now submit another answer — should be rejected
      const result2 = engine.submitPlayerAnswer('3');
      expect(result2).toEqual({ accepted: false, isCorrect: false, isFirstCorrect: false, pointsAwarded: 0 });
    });

    it('should not modify state when answer is rejected (winner already set)', () => {
      engine.submitPlayerAnswer('3'); // sets winner
      const hostScore = engine.getState().players['user_abc123'].score;

      engine.submitPlayerAnswer('3'); // rejected
      expect(engine.getState().players['user_abc123'].score).toBe(hostScore);
    });

    it('should award 4 points for correct answer (case-insensitive)', () => {
      // correctAnswer for question 0 is "3"
      const result = engine.submitPlayerAnswer('3');

      expect(result).toEqual({ accepted: true, isCorrect: true, isFirstCorrect: true, pointsAwarded: 4 });
      expect(engine.getState().players['user_abc123'].score).toBe(4);
    });

    it('should perform case-insensitive comparison', () => {
      // Create a config with a text-based answer
      const config = createTestConfig();
      config.questions[0] = {
        question: 'What is the capital of France?',
        correctAnswer: 'Paris',
        timeLimit: 15,
        points: 4,
        level: 1,
      };
      engine.cleanup();
      engine = new LocalBattleEngine();
      engine.initBattle(config);

      const result = engine.submitPlayerAnswer('paris');
      expect(result.isCorrect).toBe(true);
    });

    it('should set currentWinner to hostId when correct', () => {
      engine.submitPlayerAnswer('3');
      expect(engine.getState().currentWinner).toBe('user_abc123');
    });

    it('should set player winner flag to true when correct', () => {
      engine.submitPlayerAnswer('3');
      expect(engine.getState().players['user_abc123'].winner).toBe(true);
    });

    it('should increment consecutiveCorrect when correct', () => {
      expect(engine.getState().players['user_abc123'].consecutiveCorrect).toBe(0);
      engine.submitPlayerAnswer('3');
      expect(engine.getState().players['user_abc123'].consecutiveCorrect).toBe(1);
    });

    it('should reset opponent consecutiveCorrect to 0 when player answers correctly', () => {
      // Manually set opponent streak to simulate prior correct answers
      const state = engine.getState();
      state.players['cpu_xyz789'].consecutiveCorrect = 3;

      engine.submitPlayerAnswer('3');
      expect(engine.getState().players['cpu_xyz789'].consecutiveCorrect).toBe(0);
    });

    it('should reset player consecutiveCorrect to 0 on incorrect answer', () => {
      // Set up a streak first
      const state = engine.getState();
      state.players['user_abc123'].consecutiveCorrect = 5;

      engine.submitPlayerAnswer('wrong_answer');
      expect(engine.getState().players['user_abc123'].consecutiveCorrect).toBe(0);
    });

    it('should return incorrect feedback for wrong answer', () => {
      const result = engine.submitPlayerAnswer('999');
      expect(result).toEqual({ accepted: true, isCorrect: false, isFirstCorrect: false, pointsAwarded: 0 });
    });

    it('should not award points for incorrect answer', () => {
      engine.submitPlayerAnswer('wrong');
      expect(engine.getState().players['user_abc123'].score).toBe(0);
    });

    it('should not set currentWinner on incorrect answer', () => {
      engine.submitPlayerAnswer('wrong');
      expect(engine.getState().currentWinner).toBeNull();
    });

    it('should notify subscribers after correct answer', () => {
      const listener = jest.fn();
      engine.subscribe(listener);

      engine.submitPlayerAnswer('3');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ currentWinner: 'user_abc123' })
      );
    });

    it('should notify subscribers after incorrect answer', () => {
      const listener = jest.fn();
      engine.subscribe(listener);

      engine.submitPlayerAnswer('wrong');
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('should not notify subscribers when answer is rejected', () => {
      engine.submitPlayerAnswer('3'); // sets winner
      const listener = jest.fn();
      engine.subscribe(listener);

      engine.submitPlayerAnswer('anything'); // rejected
      expect(listener).not.toHaveBeenCalled();
    });

    it('should store the submitted answer in player state', () => {
      engine.submitPlayerAnswer('3');
      expect(engine.getState().players['user_abc123'].answer).toBe('3');
    });

    it('should throw if battle not initialized', () => {
      engine.cleanup();
      engine = new LocalBattleEngine();
      expect(() => engine.submitPlayerAnswer('3')).toThrow('Battle not initialized');
    });
  });

  describe('handleComputerAnswer', () => {
    beforeEach(() => {
      engine.initBattle(createTestConfig());
    });

    it('should throw if battle not initialized', () => {
      const freshEngine = new LocalBattleEngine();
      expect(() => freshEngine.handleComputerAnswer('3', true)).toThrow('Battle not initialized');
    });

    it('should do nothing if currentWinner is already set', () => {
      const state = engine.getState();
      // Manually set a winner to simulate player answered first
      state.currentWinner = 'user_abc123';

      engine.handleComputerAnswer('3', true);

      const updatedState = engine.getState();
      const cpuPlayer = updatedState.players['cpu_xyz789'];
      expect(cpuPlayer.score).toBe(0);
      expect(cpuPlayer.winner).toBe(false);
      expect(cpuPlayer.consecutiveCorrect).toBe(0);
    });

    it('should award 4 points and set winner when correct and first', () => {
      engine.handleComputerAnswer('3', true);

      const state = engine.getState();
      const cpuPlayer = state.players['cpu_xyz789'];
      expect(state.currentWinner).toBe('cpu_xyz789');
      expect(cpuPlayer.score).toBe(4);
      expect(cpuPlayer.winner).toBe(true);
      expect(cpuPlayer.consecutiveCorrect).toBe(1);
    });

    it('should reset host player consecutiveCorrect when computer answers correctly first', () => {
      // Give the host a streak before the computer answers
      const state = engine.getState();
      state.players['user_abc123'].consecutiveCorrect = 3;

      engine.handleComputerAnswer('3', true);

      const updatedState = engine.getState();
      expect(updatedState.players['user_abc123'].consecutiveCorrect).toBe(0);
    });

    it('should reset computer consecutiveCorrect when incorrect', () => {
      // Give the computer a streak
      const state = engine.getState();
      state.players['cpu_xyz789'].consecutiveCorrect = 5;

      engine.handleComputerAnswer('wrong', false);

      const updatedState = engine.getState();
      const cpuPlayer = updatedState.players['cpu_xyz789'];
      expect(cpuPlayer.consecutiveCorrect).toBe(0);
      expect(cpuPlayer.winner).toBe(false);
      expect(updatedState.currentWinner).toBeNull();
    });

    it('should not award points when incorrect', () => {
      engine.handleComputerAnswer('wrong', false);

      const state = engine.getState();
      const cpuPlayer = state.players['cpu_xyz789'];
      expect(cpuPlayer.score).toBe(0);
    });

    it('should record the answer string on the computer player', () => {
      engine.handleComputerAnswer('42', true);

      const state = engine.getState();
      expect(state.players['cpu_xyz789'].answer).toBe('42');
    });

    it('should record the answer string even when incorrect', () => {
      engine.handleComputerAnswer('wrong_answer', false);

      const state = engine.getState();
      expect(state.players['cpu_xyz789'].answer).toBe('wrong_answer');
    });

    it('should notify all subscribers after correct answer', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      // Clear the call from subscribe setup (initBattle already happened)
      listener.mockClear();

      engine.handleComputerAnswer('3', true);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ currentWinner: 'cpu_xyz789' })
      );
    });

    it('should notify all subscribers after incorrect answer', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.handleComputerAnswer('wrong', false);

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('should not notify subscribers when answer is rejected (winner already set)', () => {
      const state = engine.getState();
      state.currentWinner = 'user_abc123';

      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.handleComputerAnswer('3', true);

      expect(listener).not.toHaveBeenCalled();
    });

    it('should increment consecutiveCorrect cumulatively', () => {
      // Simulate multiple correct answers in a row (resetting state between questions)
      engine.handleComputerAnswer('3', true);
      let state = engine.getState();
      expect(state.players['cpu_xyz789'].consecutiveCorrect).toBe(1);

      // Reset for next question (simulate advanceQuestion)
      state.currentWinner = null;
      state.players['cpu_xyz789'].winner = false;
      state.players['cpu_xyz789'].answer = '';

      engine.handleComputerAnswer('5', true);
      state = engine.getState();
      expect(state.players['cpu_xyz789'].consecutiveCorrect).toBe(2);
    });

    it('should set currentWinner to computer userId, not hostId', () => {
      engine.handleComputerAnswer('3', true);

      const state = engine.getState();
      expect(state.currentWinner).toBe('cpu_xyz789');
      expect(state.currentWinner).not.toBe(state.hostId);
    });
  });

  describe('getCurrentQuestion', () => {
    it('should return null if battle not initialized', () => {
      expect(engine.getCurrentQuestion()).toBeNull();
    });

    it('should return the first question after init', () => {
      const config = createTestConfig();
      engine.initBattle(config);

      const q = engine.getCurrentQuestion();
      expect(q).not.toBeNull();
      expect(q!.question).toBe('1 + 2');
      expect(q!.correctAnswer).toBe('3');
    });
  });

  describe('startQuestionTimer', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      engine.initBattle(createTestConfig());
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should fire handleTimeExpiry after 15 seconds', () => {
      const spy = jest.spyOn(engine, 'handleTimeExpiry');
      engine.startQuestionTimer();

      jest.advanceTimersByTime(14999);
      expect(spy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should account for already elapsed time since questionStartedAt', () => {
      // Simulate 5 seconds already elapsed
      const state = engine.getState();
      state.questionStartedAt = Date.now() - 5000;

      const spy = jest.spyOn(engine, 'handleTimeExpiry');
      engine.startQuestionTimer();

      // Should fire after remaining 10 seconds
      jest.advanceTimersByTime(9999);
      expect(spy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should clear existing timer before setting a new one', () => {
      const spy = jest.spyOn(engine, 'handleTimeExpiry');
      engine.startQuestionTimer();

      // Start a new timer before the first fires
      jest.advanceTimersByTime(5000);
      engine.startQuestionTimer();

      // The first timer should not fire at its original 15s mark
      jest.advanceTimersByTime(10000);
      // Only the new timer's elapsed time matters
      // The new timer was started at 5s into the question, with questionStartedAt already 5s ago
      // So remaining = max(0, 15000 - (Date.now() - questionStartedAt)) 
      // In fake timers, Date.now() advances with jest.advanceTimersByTime
      // After startQuestionTimer recalculates, it fires based on remaining time
      expect(spy).toHaveBeenCalled();
    });

    it('should not fire if battle status is not playing', () => {
      const state = engine.getState();
      (state as any).status = 'finished';

      const spy = jest.spyOn(engine, 'handleTimeExpiry');
      engine.startQuestionTimer();

      jest.advanceTimersByTime(20000);
      expect(spy).not.toHaveBeenCalled();
    });

    it('should fire immediately (0ms delay) if time already exceeded', () => {
      const state = engine.getState();
      state.questionStartedAt = Date.now() - 20000; // 20 seconds ago

      const spy = jest.spyOn(engine, 'handleTimeExpiry');
      engine.startQuestionTimer();

      jest.advanceTimersByTime(0);
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  describe('handleTimeExpiry', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      engine.initBattle(createTestConfig());
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should set questionTransition to true', () => {
      engine.handleTimeExpiry();
      expect(engine.getState().questionTransition).toBe(true);
    });

    it('should notify listeners immediately', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.handleTimeExpiry();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ questionTransition: true })
      );
    });

    it('should call advanceQuestion after 1 second', () => {
      const spy = jest.spyOn(engine, 'advanceQuestion');
      engine.handleTimeExpiry();

      jest.advanceTimersByTime(999);
      expect(spy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should do nothing if state is null', () => {
      engine.cleanup();
      engine = new LocalBattleEngine();
      // Should not throw
      expect(() => engine.handleTimeExpiry()).not.toThrow();
    });
  });

  describe('handleWinnerDetected', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      engine.initBattle(createTestConfig());
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should clear the question timer', () => {
      engine.startQuestionTimer();
      const timeExpirySpy = jest.spyOn(engine, 'handleTimeExpiry');

      engine.handleWinnerDetected();

      // Advance only up to 2 seconds — the original 15s timer should NOT fire
      // (handleWinnerDetected clears it). At 2s, advanceQuestion fires which starts a new timer.
      jest.advanceTimersByTime(2000);
      // handleTimeExpiry should not have been called because original timer was cleared
      // and only 2s elapsed (new timer needs 15s)
      expect(timeExpirySpy).not.toHaveBeenCalled();
    });

    it('should set questionTransition to true', () => {
      engine.handleWinnerDetected();
      expect(engine.getState().questionTransition).toBe(true);
    });

    it('should notify listeners immediately', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.handleWinnerDetected();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ questionTransition: true })
      );
    });

    it('should call advanceQuestion after 2 seconds', () => {
      const spy = jest.spyOn(engine, 'advanceQuestion');
      engine.handleWinnerDetected();

      jest.advanceTimersByTime(1999);
      expect(spy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should do nothing if status is not playing', () => {
      const state = engine.getState();
      (state as any).status = 'finished';

      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.handleWinnerDetected();
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe('advanceQuestion', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      engine.initBattle(createTestConfig());
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('should increment currentQuestion by 1', () => {
      expect(engine.getState().currentQuestion).toBe(0);
      engine.advanceQuestion();
      expect(engine.getState().currentQuestion).toBe(1);
    });

    it('should reset both players answer to empty string', () => {
      const state = engine.getState();
      state.players['user_abc123'].answer = 'some answer';
      state.players['cpu_xyz789'].answer = 'another answer';

      engine.advanceQuestion();

      const newState = engine.getState();
      expect(newState.players['user_abc123'].answer).toBe('');
      expect(newState.players['cpu_xyz789'].answer).toBe('');
    });

    it('should reset both players winner to false', () => {
      const state = engine.getState();
      state.players['user_abc123'].winner = true;
      state.players['cpu_xyz789'].winner = false;

      engine.advanceQuestion();

      const newState = engine.getState();
      expect(newState.players['user_abc123'].winner).toBe(false);
      expect(newState.players['cpu_xyz789'].winner).toBe(false);
    });

    it('should set currentWinner to null', () => {
      const state = engine.getState();
      state.currentWinner = 'user_abc123';

      engine.advanceQuestion();

      expect(engine.getState().currentWinner).toBeNull();
    });

    it('should set questionTransition to false', () => {
      const state = engine.getState();
      state.questionTransition = true;

      engine.advanceQuestion();

      expect(engine.getState().questionTransition).toBe(false);
    });

    it('should update questionStartedAt to a new timestamp', () => {
      const originalTimestamp = engine.getState().questionStartedAt;

      jest.advanceTimersByTime(1000); // advance time
      engine.advanceQuestion();

      expect(engine.getState().questionStartedAt).toBeGreaterThan(originalTimestamp);
    });

    it('should update currentLevel from the new question', () => {
      // Questions generated by createTestQuestions have levels based on index
      engine.advanceQuestion(); // question 1 has level 1
      expect(engine.getState().currentLevel).toBe(1);

      // Advance to question index 5 (level 2)
      for (let i = 0; i < 4; i++) {
        engine.advanceQuestion();
      }
      expect(engine.getState().currentQuestion).toBe(5);
      expect(engine.getState().currentLevel).toBe(2);
    });

    it('should notify listeners', () => {
      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.advanceQuestion();
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('should start a new question timer', () => {
      const spy = jest.spyOn(engine, 'startQuestionTimer');
      engine.advanceQuestion();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('should call endBattle when reaching question 25 (index 24 completed)', () => {
      // Set to the last question (index 24)
      const state = engine.getState();
      state.currentQuestion = 24;

      // endBattle is now implemented, so it should set status to finished
      engine.advanceQuestion();
      expect(engine.getState().status).toBe('finished');
      expect(engine.getState().gameEndReason).toBe('completed');
    });

    it('should not advance past question 24', () => {
      const state = engine.getState();
      state.currentQuestion = 23;

      engine.advanceQuestion(); // advances to 24
      expect(engine.getState().currentQuestion).toBe(24);

      // Next advance should trigger endBattle
      engine.advanceQuestion();
      expect(engine.getState().status).toBe('finished');
    });

    it('should do nothing if state is null', () => {
      engine.cleanup();
      engine = new LocalBattleEngine();
      expect(() => engine.advanceQuestion()).not.toThrow();
    });

    it('should do nothing if status is not playing', () => {
      const state = engine.getState();
      (state as any).status = 'finished';

      const listener = jest.fn();
      engine.subscribe(listener);
      listener.mockClear();

      engine.advanceQuestion();
      expect(listener).not.toHaveBeenCalled();
      expect(engine.getState().currentQuestion).toBe(0); // unchanged
    });
  });
});
