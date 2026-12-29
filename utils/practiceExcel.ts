// Turns the rows of an admin's practice Excel file into questions.
import { Difficulty, parseDifficulty } from "./practiceDifficulty";

export interface ParsedPracticeRow {
  question: string;
  answer: string;
  difficulty: Difficulty;
}

export interface ParsedPracticeSheet {
  rows: ParsedPracticeRow[];
  /** Rows with an empty Difficulty, which were given the admin's selected one. */
  noDifficultyCount: number;
  /** Rows without a question or answer, or with an unknown Difficulty. */
  errorCount: number;
  /** Rows already in the app, or repeated inside the file. */
  duplicateCount: number;
}

const toText = (value: unknown): string => String(value ?? "").trim();

/** Lets "Question", "QUESTION" and "question " all match the same column. */
const normalizeHeadings = (sheetRow: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(sheetRow).map(([heading, value]) => [heading.trim().toLowerCase(), value]));

/** Identifies a question by difficulty and text, ignoring spaces and capitals. */
export const practiceQuestionKey = (difficulty: Difficulty, question: string): string =>
  `${difficulty}|${question.replace(/\s+/g, "").toLowerCase()}`;

/** Validates the rows; a row with an empty Difficulty gets the admin's selected one. */
export const parsePracticeRows = (
  sheetRows: Record<string, unknown>[],
  selectedDifficulty: Difficulty,
  existingKeys: Iterable<string> = [],
): ParsedPracticeSheet => {
  const seenKeys = new Set(existingKeys);
  const result: ParsedPracticeSheet = { rows: [], noDifficultyCount: 0, errorCount: 0, duplicateCount: 0 };

  sheetRows.map(normalizeHeadings).forEach((row) => {
    const question = toText(row.question);
    const answer = toText(row.answer);
    const difficultyText = toText(row.difficulty);
    const difficulty = difficultyText ? parseDifficulty(difficultyText) : selectedDifficulty;

    if (!question || !answer || !difficulty) {
      result.errorCount++;
      return;
    }

    const key = practiceQuestionKey(difficulty, question);
    if (seenKeys.has(key)) {
      result.duplicateCount++;
      return;
    }

    seenKeys.add(key);
    if (!difficultyText) result.noDifficultyCount++;
    result.rows.push({ question, answer, difficulty });
  });

  return result;
};
