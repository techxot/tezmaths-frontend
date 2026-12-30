/** Admin API for shared question sheets: one uploaded sheet used by a range of quiz levels. */

import { auth } from "../firebase/firebaseConfig";
import { API_URL } from "./apiConfig";

export const MAX_QUIZ_LEVEL = 100;

export interface QuestionBank {
  id: string;
  levels: number[];
  questionCount: number;
  maxDisplayQuestions: number;
  createdAt: number;
}

export interface BankQuestion {
  questionText: string;
  correctAnswer: string;
  explanation?: string;
  timeLimit: number;
}

/** Reads the From/To inputs. An empty "To" means a single level. */
export function parseLevelRange(
  from: string,
  to: string
): { from: number; to: number } | { error: string } {
  const read = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : NaN);
  const fromLevel = read(from);
  const toLevel = to.trim() ? read(to) : fromLevel;
  const valid = (n: number) => n >= 1 && n <= MAX_QUIZ_LEVEL;
  if (!valid(fromLevel) || !valid(toLevel)) {
    return { error: `Levels must be whole numbers from 1 to ${MAX_QUIZ_LEVEL}` };
  }
  if (fromLevel > toLevel) {
    return { error: "From Level cannot be greater than To Level" };
  }
  return { from: fromLevel, to: toLevel };
}

/** [1,2,3,7] → "1–3, 7" */
export function formatLevels(levels: number[]): string {
  const ranges: [number, number][] = [];
  for (const level of [...levels].sort((a, b) => a - b)) {
    const last = ranges[ranges.length - 1];
    if (last && level === last[1] + 1) last[1] = level;
    else ranges.push([level, level]);
  }
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

async function request(method: string, path = "", body?: object): Promise<any> {
  const idToken = await auth.currentUser?.getIdToken();
  const response = await fetch(`${API_URL}/api/quizzes/banks${path}`, {
    method,
    headers: { "Authorization": `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error?.message || `Server returned ${response.status}`);
  }
  return data;
}

export const questionBankApi = {
  async list(): Promise<QuestionBank[]> {
    return (await request("GET")).banks;
  },
  async getQuestions(bankId: string): Promise<BankQuestion[]> {
    return (await request("GET", `/${bankId}/questions`)).questions;
  },
  async create(input: {
    fromLevel: number;
    toLevel: number;
    maxDisplayQuestions: number;
    questions: BankQuestion[];
  }): Promise<QuestionBank> {
    return (await request("POST", "", input)).bank;
  },
  async updateMaxDisplay(bankId: string, maxDisplayQuestions: number): Promise<void> {
    await request("PATCH", `/${bankId}`, { maxDisplayQuestions });
  },
  async remove(bankId: string): Promise<void> {
    await request("DELETE", `/${bankId}`);
  },
  async unlinkLevel(level: number): Promise<void> {
    await request("DELETE", `/levels/${level}`);
  },
};
