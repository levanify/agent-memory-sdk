/** LongMemEval-S as turns that the memory can take in. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Question {
  question_id: string; question_type: string; question: string; answer: string | number; question_date: string;
  answer_session_ids: string[]; haystack_session_ids: string[]; haystack_dates: string[];
  haystack_sessions: { role: 'user' | 'assistant'; content: string }[][];
}
export interface Turn { session: string; turn: string; user: string; assistant: string; at: string }

/** The 470 questions that have an answer. */
export const load = (file: string): Question[] => (JSON.parse(readFileSync(file, 'utf8')) as Question[]).filter((q) => !q.question_id.endsWith('_abs'));

export const order = (q: Question): string => createHash('sha1').update(q.question_id).digest('hex');
/** Search was tuned on one half of the questions. This is the other half. */
export const heldOut = (q: Question): boolean => parseInt(order(q).slice(0, 8), 16) % 2 === 0;

const time = (s: string) => new Date(`${s.replace(/ \(\w+\)/, '').replaceAll('/', '-').replace(' ', 'T')}:00Z`).getTime();
/** When a conversation took place, had the question been asked today. Without this, "two weeks ago" means nothing. */
export const heldOn = (q: Question, i: number): Date => new Date(Date.now() - time(q.question_date) + time(q.haystack_dates[i]!));

export function turnsOf(q: Question): Turn[] {
  /** Never later than now, and still in order: turns with one time would be sorted by chance, and the score would change from run to run. */
  const at = (i: number, length: number, n: number) => new Date(Math.min(Date.now() - (length - n) * 1000, heldOn(q, i).getTime() + n * 60_000)).toISOString();
  return q.haystack_sessions.flatMap((session, i) => {
    const out: Turn[] = [];
    for (const m of session) {
      if (m.role === 'user' || !out.length) out.push({ session: q.haystack_session_ids[i]!, turn: String(out.length), user: '', assistant: '', at: at(i, session.length, out.length) });
      const last = out.at(-1)!;
      last[m.role] += (last[m.role] ? '\n' : '') + m.content;
    }
    return out;
  }).filter((t) => t.user || t.assistant);
}
