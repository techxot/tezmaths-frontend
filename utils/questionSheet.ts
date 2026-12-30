/** Reads an uploaded question sheet, with limits that keep the admin screen responsive. */

import * as XLSX from "xlsx";

export const MAX_SHEET_MB = 1;
export const MAX_SHEET_QUESTIONS = 1000;
// A tiny file can still claim a million formatted blank rows, so cap what is read.
const MAX_ROWS = 5000;
const MAX_COLUMNS = 50;

export interface SheetQuestion {
  questionText: string;
  correctAnswer: string;
  explanation: string;
  timeLimit: number;
}

/** Returns an error message, or null when the size is fine or unknown. */
export function checkSheetSize(bytes?: number): string | null {
  if (!bytes || bytes <= MAX_SHEET_MB * 1024 * 1024) return null;
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  return (
    `This file is ${mb} MB. The limit is ${MAX_SHEET_MB} MB. ` +
    "Remove images and extra sheets, or split the questions into smaller files."
  );
}

export function parseQuestionSheet(base64: string): SheetQuestion[] {
  const workbook = XLSX.read(base64, { type: "base64", cellDates: true, sheetRows: MAX_ROWS + 1 });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet?.["!ref"]) throw new Error("The Excel file is empty");
  if (XLSX.utils.decode_range(sheet["!ref"]).e.r >= MAX_ROWS) {
    throw new Error(
      `The sheet has more than ${MAX_ROWS} rows. Delete the extra or blank rows below your questions.`
    );
  }

  const range = XLSX.utils.decode_range(sheet["!ref"]);
  range.e.c = Math.min(range.e.c, range.s.c + MAX_COLUMNS - 1);
  const rows = XLSX.utils.sheet_to_json<any[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
    range,
  });
  if (rows.length < 2) {
    throw new Error("Excel file must contain at least a header row and one data row");
  }

  const text = (cell: any) => String(cell ?? "").trim();
  const headers = rows[0].map((h) => text(h).toLowerCase());
  const column = (name: string) => headers.indexOf(name);
  const missing = ["question text", "correct answer"].filter((name) => column(name) === -1);
  if (missing.length > 0) {
    throw new Error(
      `Missing required columns: ${missing.join(", ")}\n\n` +
      "Expected columns: question text, correct answer, explanation, time limit\n" +
      `Found columns: ${headers.filter(Boolean).join(", ")}`
    );
  }

  const questions = rows
    .slice(1)
    .map((row) => {
      const timeLimit = parseInt(text(row[column("time limit")]), 10);
      return {
        questionText: text(row[column("question text")]),
        correctAnswer: text(row[column("correct answer")]),
        explanation: text(row[column("explanation")]),
        timeLimit: isNaN(timeLimit) ? 30 : Math.max(1, timeLimit),
      };
    })
    .filter((q) => q.questionText && q.correctAnswer);

  if (questions.length === 0) {
    throw new Error("No valid questions found in the Excel file. Please check your data format.");
  }
  if (questions.length > MAX_SHEET_QUESTIONS) {
    throw new Error(
      `This file has ${questions.length} questions. The limit is ${MAX_SHEET_QUESTIONS} per upload.`
    );
  }
  return questions;
}
