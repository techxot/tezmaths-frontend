// utils/quizQuestionProvider.ts
// Provides 25 shuffled questions for bot battles from cache or fallback.

import { getQuizzesForLevels } from "./QuizCacheService";
import {
  processQuizData,
  collectQuestionsFromLevels,
  generateFallbackQuestions,
  shuffleArray,
} from "./battleManager";

export interface Question {
  question: string;
  correctAnswer: string;
  timeLimit: number; // always 15
  points: number; // always 4
  explanation?: string;
  level: number;
}

const REQUIRED_QUESTION_COUNT = 25;
const START_LEVEL = 1;
const MAX_LEVELS = 10;

/**
 * Retrieves exactly 25 questions for a bot battle.
 *
 * Strategy:
 * 1. Pull cached quizzes from QuizCacheService (levels 1-10)
 * 2. Process and collect questions using existing utility functions
 * 3. If fewer than 25 questions available, generate fallback arithmetic questions
 * 4. Shuffle the final list to avoid predictable sequences
 * 5. Return exactly 25 questions
 *
 * Validates: Requirements 2.1, 2.2, 2.3, 2.4
 */
export async function getQuestions(): Promise<Question[]> {
  try {
    // Build levels array [1..10]
    const levels: number[] = [];
    for (let l = START_LEVEL; l <= MAX_LEVELS; l++) {
      levels.push(l);
    }

    // Fetch cached quizzes for all levels
    const quizzesByLevel = await getQuizzesForLevels(levels);

    // Convert Map to flat object for processQuizData compatibility
    let hasData = false;
    const quizzesData: Record<number, any> = {};
    let idx = 0;
    for (const [, quizzes] of quizzesByLevel.entries()) {
      if (quizzes && quizzes.length > 0) {
        hasData = true;
        for (const quiz of quizzes) {
          quizzesData[idx] = quiz;
          idx++;
        }
      }
    }

    // If cache is empty, use fallback questions
    if (!hasData) {
      const fallback = generateFallbackQuestions(REQUIRED_QUESTION_COUNT);
      return shuffleArray(fallback).slice(0, REQUIRED_QUESTION_COUNT) as Question[];
    }

    // Process raw quiz data into questions grouped by level
    const { questionsByLevel } = processQuizData(quizzesData, START_LEVEL, MAX_LEVELS);
    const availableLevels = Object.keys(questionsByLevel)
      .map(Number)
      .sort((a: number, b: number) => a - b);

    // If processing yielded no usable levels, use fallback
    if (availableLevels.length === 0) {
      const fallback = generateFallbackQuestions(REQUIRED_QUESTION_COUNT);
      return shuffleArray(fallback).slice(0, REQUIRED_QUESTION_COUNT) as Question[];
    }

    // Collect questions from available levels
    let questions: Question[] = collectQuestionsFromLevels(questionsByLevel, availableLevels);

    // If fewer than 25 questions collected, supplement with fallback
    if (questions.length < REQUIRED_QUESTION_COUNT) {
      const fallbackNeeded = REQUIRED_QUESTION_COUNT - questions.length;
      const fallback = generateFallbackQuestions(fallbackNeeded);
      questions = questions.concat(fallback);
    }

    // Shuffle and trim to exactly 25
    questions = shuffleArray(questions).slice(0, REQUIRED_QUESTION_COUNT);

    return questions as Question[];
  } catch (error) {
    // On any error, fall back to generated arithmetic questions
    console.warn("[QuizQuestionProvider] Error sourcing questions, using fallback:", error);
    const fallback = generateFallbackQuestions(REQUIRED_QUESTION_COUNT);
    return shuffleArray(fallback).slice(0, REQUIRED_QUESTION_COUNT) as Question[];
  }
}
