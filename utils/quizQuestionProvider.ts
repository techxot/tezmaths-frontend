// utils/quizQuestionProvider.ts
// Provides 25 shuffled questions for bot battles from cache or fallback.

import { auth } from "../firebase/firebaseConfig";
import { API_URL } from "./apiConfig";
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
 * 1. Fast path: Fetch 25 lightweight sampled questions from backend (~15KB)
 * 2. Fallback: Pull from local QuizCacheService or generate arithmetic questions
 * 3. Return exactly 25 questions
 */
export async function getQuestions(): Promise<Question[]> {
  try {
    // ─── Fast path: Dedicated battle questions API (~15KB vs ~2.5MB) ─────────
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const response = await fetch(`${API_URL}/api/quizzes/battle-questions?count=${REQUIRED_QUESTION_COUNT}`, {
        headers: {
          "Authorization": `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
      });

      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data.questions) && data.questions.length >= REQUIRED_QUESTION_COUNT) {
          const selected = data.questions.slice(0, REQUIRED_QUESTION_COUNT).map((q: any) => ({
            question: q.question || q.questionText,
            correctAnswer: q.correctAnswer?.toString() ?? "",
            timeLimit: q.timeLimit || 15,
            points: q.points || 4,
            explanation: q.explanation || "",
            level: q.level || 1,
          }));
          return shuffleArray(selected) as Question[];
        }
      }
    } catch (_) {
      // Fall through to existing local logic
    }

    // ─── Fallback: Load from local levels cache ──────────────────────────────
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
