/**
 * What went wrong, said twice: once for the person whose memory it is, and once for the log. Whoever runs the server reads
 * the log, and the message of a database, a parser or a model can repeat the words it was given. So the log gets our own
 * words, or only the kind of error and where it happened.
 */
import { AccessError } from '@agent-access/client';
import type { z } from 'zod';
import { MemoryError } from '../types.js';

export class Problem extends Error {
  override name = 'Problem';
  /** `theirs` is how somebody else put it, such as the provider of a model. Only the person reads that. */
  constructor(readonly ours: string, theirs = '') { super(theirs ? `${ours}: ${theirs}` : ours); }
}
/** Whatever went wrong in something that others wrote. */
export const failure = (what: string, e: unknown): Problem => (e instanceof Problem ? e : new Problem(`${what} failed (${kindOf(e)})`, e instanceof Error ? e.message : ''));

export const SORRY = 'Something went wrong on the server.';
/** All of these say in our own words what is wrong. Agent Access knows nothing of what is remembered. */
const isPlain = (e: unknown): e is Error => e instanceof Problem || e instanceof MemoryError || e instanceof AccessError;

export const forPerson = (e: unknown): string => (isPlain(e) ? e.message : SORRY);
/** To keep with the memory. Without their words, which may quote a turn that is erased one day. */
export const forLater = (e: unknown): string => (e instanceof Problem ? e.ours : forPerson(e));
export function forLog(e: unknown): string {
  if (e instanceof Problem) return e.ours;
  if (isPlain(e)) return e.message;
  const frames = e instanceof Error ? (e.stack ?? '').replace(e.message, () => '').split('\n').filter((line) => line.startsWith('    at ')) : [];
  return [kindOf(e), ...frames].join('\n');
}
/** Such as "TypeError, ECONNREFUSED": a failed connection says why only in its cause. */
function kindOf(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const code = 'code' in e && /^\w{1,40}$/.test(String(e.code)) ? ` ${String(e.code)}` : '';
  return `${e.name}${code}${e.cause === undefined ? '' : `, ${kindOf(e.cause)}`}`;
}

/** What is wrong with something that was sent. It names fields, and never what was in them. */
export const wrongInput = (e: z.ZodError): string => e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
