// utils/computerOpponentScheduler.ts
import {
  OPPONENT_NAMES,
  OPPONENT_AVATARS,
  COMPUTER_MIN_ANSWER_TIME,
  COMPUTER_MAX_ANSWER_TIME,
} from './computerOpponent';

export interface Question {
  question: string;
  correctAnswer: string;
  timeLimit: number;
  points: number;
  level: number;
  explanation?: string;
}

type AnswerCallback = (answer: string, isCorrect: boolean) => void;
type StatusGetter = () => string;

/**
 * ComputerOpponentScheduler manages bot answer timing and correctness
 * for client-side bot battles. It reuses the same name pool, avatar selection,
 * and answer generation logic as the existing ComputerOpponent class, but
 * calls an in-memory callback instead of writing to Firebase.
 */
export class ComputerOpponentScheduler {
  private onAnswer: AnswerCallback;
  private getStatus: StatusGetter;
  private pendingTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(onAnswer: AnswerCallback, getStatus: StatusGetter) {
    this.onAnswer = onAnswer;
    this.getStatus = getStatus;
  }

  /**
   * Generate a bot identity using the same pools as the existing ComputerOpponent class.
   */
  generateIdentity(): { name: string; avatar: number; userId: string } {
    const name = OPPONENT_NAMES[Math.floor(Math.random() * OPPONENT_NAMES.length)];
    const avatar = OPPONENT_AVATARS[Math.floor(Math.random() * OPPONENT_AVATARS.length)];
    const userId = this.generateUserId();
    return { name, avatar, userId };
  }

  /**
   * Schedule a bot answer for the current question.
   * Sets a setTimeout with a random delay between COMPUTER_MIN_ANSWER_TIME and COMPUTER_MAX_ANSWER_TIME.
   * When the timeout fires, generates an answer with 80% correct probability
   * and calls the onAnswer callback.
   */
  scheduleAnswer(questionData: Question, questionIndex: number): void {
    this.clearPendingAnswer();

    const delay = Math.floor(
      Math.random() * (COMPUTER_MAX_ANSWER_TIME - COMPUTER_MIN_ANSWER_TIME + 1)
    ) + COMPUTER_MIN_ANSWER_TIME;

    this.pendingTimeout = setTimeout(() => {
      // Guard: don't fire if battle is no longer playing
      if (this.getStatus() !== 'playing') {
        return;
      }

      const answer = this.generateAnswer(questionData.correctAnswer);
      const isCorrect =
        questionData.correctAnswer.toString().toLowerCase() === answer.toLowerCase();

      this.onAnswer(answer, isCorrect);
    }, delay);
  }

  /**
   * Clear the pending answer timeout for the current question.
   * Called when advancing to the next question or ending the battle.
   */
  clearPendingAnswer(): void {
    if (this.pendingTimeout !== null) {
      clearTimeout(this.pendingTimeout);
      this.pendingTimeout = null;
    }
  }

  /**
   * Cleanup all timeouts. Called on battle end or component unmount.
   */
  cleanup(): void {
    this.clearPendingAnswer();
  }

  /**
   * Generate an answer with 80% probability of being correct.
   * Uses the same logic as the existing ComputerOpponent.generateAnswer().
   */
  private generateAnswer(correctAnswer: string): string {
    const shouldBeCorrect = Math.random() < 0.80;

    if (shouldBeCorrect) {
      return correctAnswer.toString();
    }

    const correct = parseFloat(correctAnswer);
    if (isNaN(correct)) {
      return correctAnswer.toString();
    }

    const wrongOptions = [
      correct + Math.floor(Math.random() * 5) + 1,
      correct - Math.floor(Math.random() * 5) - 1,
      correct + 10,
      correct - 10,
    ];

    return wrongOptions[Math.floor(Math.random() * wrongOptions.length)].toString();
  }

  /**
   * Generate a userId with `cpu_` prefix followed by 20 random alphanumeric characters.
   * Same logic as the existing ComputerOpponent.generateUserId().
   */
  private generateUserId(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let id = 'cpu_';
    for (let i = 0; i < 20; i++) {
      id += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return id;
  }
}

export default ComputerOpponentScheduler;
