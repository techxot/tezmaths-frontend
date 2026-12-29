// Single source of truth for Practice Mode difficulties (Firebase: practiceQuestions/{topicId}/{difficulty}).

const DIFFICULTY_KEYS = ["easy", "moderate", "difficult"] as const;

export type Difficulty = (typeof DIFFICULTY_KEYS)[number];

interface DifficultyConfig {
  label: string;
  hint: string;
  /** Words accepted in the Excel "Difficulty" column, in lower case. */
  excelNames: string[];
}

interface NumberRange {
  min: number;
  max: number;
  multMax: number;
}

const DIFFICULTY_CONFIG: Record<Difficulty, DifficultyConfig> = {
  easy: { label: "Easy", hint: "Small numbers — warm up", excelNames: ["easy"] },
  moderate: { label: "Moderate", hint: "Medium numbers — build speed", excelNames: ["moderate", "medium"] },
  difficult: { label: "Difficult", hint: "Large numbers — real challenge", excelNames: ["difficult", "hard"] },
};

/** Number sizes for the Math Runner game (not merged yet); Practice shows only uploaded questions. */
export const GENERATED_RANGES: Record<Difficulty, NumberRange> = {
  easy: { min: 1, max: 20, multMax: 5 },
  moderate: { min: 10, max: 150, multMax: 10 },
  difficult: { min: 50, max: 999, multMax: 12 },
};

export const DEFAULT_DIFFICULTY: Difficulty = "easy";

/** Questions per round, set by the admin (Firebase: practiceTopics/{topicId}/maxQuestions). */
export type MaxQuestions = Partial<Record<Difficulty, number>>;

export const DEFAULT_MAX_QUESTIONS = 20;
export const MAX_QUESTIONS_LIMIT = 100;
export const MAX_QUESTIONS_OPTIONS = [20, 25, 30];

export const DIFFICULTIES = DIFFICULTY_KEYS.map((key) => ({
  key,
  label: DIFFICULTY_CONFIG[key].label,
  hint: DIFFICULTY_CONFIG[key].hint,
}));

export const isDifficulty = (value: unknown): value is Difficulty =>
  DIFFICULTY_KEYS.some((key) => key === value);

export const getDifficultyLabel = (difficulty: Difficulty): string => DIFFICULTY_CONFIG[difficulty].label;

/** Reads a whole number from 1 to MAX_QUESTIONS_LIMIT, or returns null when it is not one. */
export const parseMaxQuestions = (value: unknown): number | null => {
  const text = String(value ?? "").trim();
  const max = /^\d+$/.test(text) ? Number(text) : 0;
  return max >= 1 && max <= MAX_QUESTIONS_LIMIT ? max : null;
};

export const getMaxQuestions = (settings: MaxQuestions | undefined, difficulty: Difficulty): number =>
  parseMaxQuestions(settings?.[difficulty]) ?? DEFAULT_MAX_QUESTIONS;

/** Reads a difficulty typed by the admin, or returns null when it is not a known name. */
export const parseDifficulty = (value: unknown): Difficulty | null => {
  const name = String(value ?? "").trim().toLowerCase();
  return DIFFICULTY_KEYS.find((key) => DIFFICULTY_CONFIG[key].excelNames.includes(name)) ?? null;
};
