/**
 * LocalBattleEngine — Client-Side Bot Battle State Manager
 *
 * Manages bot battle state entirely in memory without Firebase.
 * Produces the same data structure shape as Firebase room documents
 * so the Battle_Screen UI requires minimal changes.
 *
 * Human-vs-human battles remain on the Firebase path — this engine
 * only activates when the opponent is a computer player.
 */

// ─── Interfaces ─────────────────────────────────────────────────────────────

export interface PlayerData {
  name: string;
  username: string;
  avatar: number;
  userId: string;
  connected: boolean;
  isHost: boolean;
  isComputer?: boolean;
}

export interface Question {
  question: string;
  correctAnswer: string;
  timeLimit: number;
  points: number;
  explanation?: string;
  level: number;
  signature?: string;
}

export interface BotBattleConfig {
  hostPlayer: PlayerData;
  computerPlayer: PlayerData;
  questions: Question[];
}

export interface AnswerResult {
  accepted: boolean;
  isCorrect: boolean;
  isFirstCorrect: boolean;
  pointsAwarded: number;
}

export interface PlayerResult {
  userId: string;
  username: string;
  score: number;
  avatar: number;
  finalScore: number;
  isWinner: boolean;
  placement: number;
}

export interface BattlePlayer {
  name: string;
  username: string;
  avatar: number;
  userId: string;
  score: number;
  answer: string;
  winner: boolean;
  consecutiveCorrect: number;
  connected: boolean;
  isHost: boolean;
  isComputer?: boolean;
}

export interface BattleState {
  status: 'playing' | 'finished';
  hostId: string;
  currentQuestion: number;
  totalQuestions: number;
  questionTimeLimit: number;
  questionStartedAt: number;
  questionTransition: boolean;
  nextQuestionStartTime: number | null;
  currentWinner: string | null;
  currentLevel: number;
  players: {
    [userId: string]: BattlePlayer;
  };
  gameEndReason: string | null;
  results: PlayerResult[] | null;
  finishedAt: number | null;
}

export type BattleStateListener = (state: BattleState) => void;

// ─── Constants ──────────────────────────────────────────────────────────────

const TOTAL_QUESTIONS = 25;
const QUESTION_TIME_LIMIT = 15;

// ─── LocalBattleEngine Class ────────────────────────────────────────────────

export class LocalBattleEngine {
  private state: BattleState | null = null;
  private listeners: Set<BattleStateListener> = new Set();
  private timeouts: Set<ReturnType<typeof setTimeout>> = new Set();
  private questions: Question[] = [];

  /**
   * Initialize a new bot battle with the given configuration.
   * Creates a BattleState matching the Firebase room document schema.
   */
  initBattle(config: BotBattleConfig): BattleState {
    const { hostPlayer, computerPlayer, questions } = config;

    // Guard: only activate for computer opponents
    if (!computerPlayer.userId.startsWith('cpu_') && !computerPlayer.isComputer) {
      throw new Error(
        'LocalBattleEngine can only be used with computer opponents (cpu_ prefix or isComputer: true)'
      );
    }

    this.questions = questions;

    const now = Date.now();

    this.state = {
      status: 'playing',
      hostId: hostPlayer.userId,
      currentQuestion: 0,
      totalQuestions: TOTAL_QUESTIONS,
      questionTimeLimit: QUESTION_TIME_LIMIT,
      questionStartedAt: now,
      questionTransition: false,
      nextQuestionStartTime: null,
      currentWinner: null,
      currentLevel: 1,
      players: {
        [hostPlayer.userId]: {
          name: hostPlayer.name,
          username: hostPlayer.username,
          avatar: hostPlayer.avatar,
          userId: hostPlayer.userId,
          score: 0,
          answer: '',
          winner: false,
          consecutiveCorrect: 0,
          connected: true,
          isHost: true,
        },
        [computerPlayer.userId]: {
          name: computerPlayer.name,
          username: computerPlayer.username,
          avatar: computerPlayer.avatar,
          userId: computerPlayer.userId,
          score: 0,
          answer: '',
          winner: false,
          consecutiveCorrect: 0,
          connected: true,
          isHost: false,
          isComputer: true,
        },
      },
      gameEndReason: null,
      results: null,
      finishedAt: null,
    };

    this.notifyListeners();
    return this.state;
  }

  /**
   * Subscribe to battle state changes.
   * Returns an unsubscribe function.
   */
  subscribe(listener: BattleStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Get the current battle state.
   */
  getState(): BattleState {
    if (!this.state) {
      throw new Error('Battle not initialized. Call initBattle() first.');
    }
    return this.state;
  }

  /**
   * Get the current question data.
   */
  getCurrentQuestion(): Question | null {
    if (!this.state) return null;
    return this.questions[this.state.currentQuestion] || null;
  }

  /**
   * Register a timeout that will be cleaned up on cleanup().
   */
  registerTimeout(timeoutId: ReturnType<typeof setTimeout>): void {
    this.timeouts.add(timeoutId);
  }

  /**
   * Clear a specific registered timeout.
   */
  clearRegisteredTimeout(timeoutId: ReturnType<typeof setTimeout>): void {
    clearTimeout(timeoutId);
    this.timeouts.delete(timeoutId);
  }

  /**
   * Clean up all timeouts and listeners. Call on component unmount.
   */
  cleanup(): void {
    // Clear all registered timeouts
    for (const timeoutId of this.timeouts) {
      clearTimeout(timeoutId);
    }
    this.timeouts.clear();

    // Remove all listeners
    this.listeners.clear();

    // Reset state
    this.state = null;
    this.questions = [];
  }

  // ─── Methods to be implemented in subsequent tasks ──────────────────────

  /**
   * Submit a player answer for the current question.
   * Performs case-insensitive comparison against the correct answer.
   * Returns early if a winner already exists for this question.
   */
  submitPlayerAnswer(answer: string): AnswerResult {
    if (!this.state) {
      throw new Error('Battle not initialized. Call initBattle() first.');
    }

    // If a winner already exists for this question, reject the submission
    if (this.state.currentWinner !== null) {
      return { accepted: false, isCorrect: false, isFirstCorrect: false, pointsAwarded: 0 };
    }

    const correctAnswer = this.questions[this.state.currentQuestion].correctAnswer;
    const isCorrect = correctAnswer.toLowerCase() === answer.toLowerCase();
    const hostId = this.state.hostId;

    if (isCorrect) {
      // Correct answer and first to answer: award points and set winner
      this.state.currentWinner = hostId;
      this.state.players[hostId].score += 4;
      this.state.players[hostId].winner = true;
      this.state.players[hostId].consecutiveCorrect += 1;
      this.state.players[hostId].answer = answer;

      // Reset opponent's consecutiveCorrect
      const opponentId = Object.keys(this.state.players).find(id => id !== hostId);
      if (opponentId) {
        this.state.players[opponentId].consecutiveCorrect = 0;
      }

      this.notifyListeners();
      return { accepted: true, isCorrect: true, isFirstCorrect: true, pointsAwarded: 4 };
    } else {
      // Incorrect answer: reset player's consecutiveCorrect
      this.state.players[hostId].consecutiveCorrect = 0;
      this.state.players[hostId].answer = answer;

      this.notifyListeners();
      return { accepted: true, isCorrect: false, isFirstCorrect: false, pointsAwarded: 0 };
    }
  }

  /**
   * Handle a computer opponent's answer for the current question.
   * Updates state when the computer answers — awards points if correct and first,
   * resets streak if incorrect, or does nothing if a winner already exists.
   */
  handleComputerAnswer(answer: string, isCorrect: boolean): void {
    if (!this.state) {
      throw new Error('Battle not initialized. Call initBattle() first.');
    }

    // If a winner already exists for this question, reject the answer
    if (this.state.currentWinner !== null) {
      return;
    }

    // Find the computer player and the host player
    const computerPlayer = Object.values(this.state.players).find((p) => p.isComputer);
    const hostPlayer = this.state.players[this.state.hostId];

    if (!computerPlayer || !hostPlayer) {
      return;
    }

    // Record the computer's answer
    this.state.players[computerPlayer.userId].answer = answer;

    if (isCorrect) {
      // Correct and first: award winner status and points
      this.state.currentWinner = computerPlayer.userId;
      this.state.players[computerPlayer.userId].score += 4;
      this.state.players[computerPlayer.userId].winner = true;
      this.state.players[computerPlayer.userId].consecutiveCorrect += 1;
      // Reset the host player's consecutive correct streak
      this.state.players[hostPlayer.userId].consecutiveCorrect = 0;
    } else {
      // Incorrect: reset computer's consecutive correct streak
      this.state.players[computerPlayer.userId].consecutiveCorrect = 0;
    }

    this.notifyListeners();
  }

  // ─── Timer and Question Progression (Task 1.4) ─────────────────────────

  /** Handle for the current question timer timeout */
  private questionTimerHandle: ReturnType<typeof setTimeout> | null = null;

  /**
   * Start the question timer. Fires after 15 seconds from `questionStartedAt`.
   * Uses Date.now() timestamps for resilience to device sleep/background.
   * Should be called after initBattle() and after each advanceQuestion().
   */
  startQuestionTimer(): void {
    if (!this.state || this.state.status !== 'playing') return;

    // Clear any existing timer
    if (this.questionTimerHandle !== null) {
      this.clearRegisteredTimeout(this.questionTimerHandle);
      this.questionTimerHandle = null;
    }

    const elapsed = Date.now() - this.state.questionStartedAt;
    const remaining = Math.max(0, QUESTION_TIME_LIMIT * 1000 - elapsed);

    const handle = setTimeout(() => {
      this.questionTimerHandle = null;
      this.handleTimeExpiry();
    }, remaining);

    this.questionTimerHandle = handle;
    this.registerTimeout(handle);
  }

  /**
   * Handle question timer expiry.
   * Sets questionTransition to true, notifies listeners (1-second "Better Luck" display),
   * then advances to the next question after 1 second.
   */
  handleTimeExpiry(): void {
    if (!this.state || this.state.status !== 'playing') return;

    // Set transition state for "Better Luck" display
    this.state.questionTransition = true;
    this.notifyListeners();

    // Wait 1 second for "Better Luck" display, then advance
    const handle = setTimeout(() => {
      this.advanceQuestion();
    }, 1000);

    this.registerTimeout(handle);
  }

  /**
   * Handle winner detected flow.
   * Clears the timer, sets questionTransition to true, notifies listeners,
   * then advances to the next question after 2 seconds.
   */
  handleWinnerDetected(): void {
    if (!this.state || this.state.status !== 'playing') return;

    // Clear the question timer
    if (this.questionTimerHandle !== null) {
      this.clearRegisteredTimeout(this.questionTimerHandle);
      this.questionTimerHandle = null;
    }

    // Set transition state for winner display
    this.state.questionTransition = true;
    this.notifyListeners();

    // Wait 2 seconds for winner display, then advance
    const handle = setTimeout(() => {
      this.advanceQuestion();
    }, 2000);

    this.registerTimeout(handle);
  }

  /**
   * Advance to the next question.
   * Increments currentQuestion, resets per-question state, and starts the next timer.
   * If all 25 questions are done, calls endBattle() instead.
   */
  advanceQuestion(): void {
    if (!this.state || this.state.status !== 'playing') return;

    const nextQuestion = this.state.currentQuestion + 1;

    // All 25 questions completed (index 24 was the last)
    if (nextQuestion >= TOTAL_QUESTIONS) {
      this.endBattle();
      return;
    }

    // Advance to next question
    this.state.currentQuestion = nextQuestion;
    this.state.questionStartedAt = Date.now();
    this.state.questionTransition = false;
    this.state.currentWinner = null;

    // Update level from the new question
    const nextQ = this.questions[nextQuestion];
    if (nextQ) {
      this.state.currentLevel = nextQ.level;
    }

    // Reset both players' per-question state
    for (const player of Object.values(this.state.players)) {
      player.answer = '';
      player.winner = false;
    }

    this.notifyListeners();

    // Start timer for the new question
    this.startQuestionTimer();
  }

  /**
   * End the battle and generate results.
   * Sets status to finished, generates sorted results, clears timers, and notifies listeners.
   */
  endBattle(): PlayerResult[] {
    if (!this.state) {
      throw new Error('Battle not initialized. Call initBattle() first.');
    }

    // 1. Set status and timestamps
    this.state.status = 'finished';
    this.state.finishedAt = Date.now();
    this.state.gameEndReason = 'completed';

    // 2. Generate results from players, sorted by score descending
    const playerEntries = Object.values(this.state.players);
    const sorted = [...playerEntries].sort((a, b) => b.score - a.score);

    const results: PlayerResult[] = sorted.map((player, index) => ({
      userId: player.userId,
      username: player.username,
      score: player.score,
      avatar: player.avatar,
      finalScore: player.score,
      isWinner: index === 0,
      placement: index + 1,
    }));

    // 3. Set results on state
    this.state.results = results;

    // 4. Clear the question timer
    if (this.questionTimerHandle !== null) {
      this.clearRegisteredTimeout(this.questionTimerHandle);
      this.questionTimerHandle = null;
    }

    // 5. Notify listeners
    this.notifyListeners();

    // 6. Return results
    return results;
  }

  // ─── Private Helpers ────────────────────────────────────────────────────

  /**
   * Notify all subscribed listeners of state changes.
   */
  private notifyListeners(): void {
    if (!this.state) return;
    const stateCopy = { ...this.state };
    for (const listener of this.listeners) {
      listener(stateCopy);
    }
  }
}
