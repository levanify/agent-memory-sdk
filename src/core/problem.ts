/**
 * What went wrong, said twice: once for the person whose memory it is, and once for the log. Whoever runs the server reads
 * the log, and the message of a database, a parser or a model can repeat the words it was given. So the log gets our own
 * words, or only the kind of error and where it happened.
 */
import { AccessError } from '@agent-access/client';
import { AccessRefused, AccessUnreachable } from '@agent-access/client/effect';
import { Cause, Effect, Exit, Logger, Schema } from 'effect';
import { Conflict, Forbidden, Invalid, NotFound, SORRY, Unauthorized } from '../errors.js';

/** `theirs` is how somebody else put it, such as the provider of a model. Only the person reads that. */
const words = { ours: Schema.String, theirs: Schema.optionalKey(Schema.String) };
const both = ({ ours, theirs }: { ours: string; theirs?: string }): string => (theirs ? `${ours}: ${theirs}` : ours);

export class Problem extends Schema.TaggedError<Problem, { readonly brand: unique symbol }>()('Problem', words) { override get message(): string { return both(this); } }
/** The model answered, but not usefully: refused, cut off or not JSON. Asking again the same way will not help. It was paid for all the same. */
export class UnusableAnswer extends Schema.TaggedError<UnusableAnswer, { readonly brand: unique symbol }>()('UnusableAnswer', { ...words, inputTokens: Schema.Finite, outputTokens: Schema.Finite }) { override get message(): string { return both(this); } }
/** The provider refused this very input, for example because it is too long. */
export class RejectedInput extends Schema.TaggedError<RejectedInput, { readonly brand: unique symbol }>()('RejectedInput', words) { override get message(): string { return both(this); } }

/** How a model fails. */
export type ModelFailure = Problem | UnusableAnswer | RejectedInput;
export const MODEL_FAILURES = ['Problem', 'UnusableAnswer', 'RejectedInput'] as const;
const isOurs = (e: unknown): e is ModelFailure => e instanceof Problem || e instanceof UnusableAnswer || e instanceof RejectedInput;

/** Whatever went wrong in something that others wrote. */
export const failure = (what: string, e: unknown): ModelFailure => (isOurs(e) ? e : new Problem({ ours: `${what} failed (${kindOf(e)})`, theirs: e instanceof Error ? e.message : '' }));

/** All of these say in our own words what is wrong. Agent Access knows nothing of what is remembered. */
const PLAIN = [Invalid, Unauthorized, Forbidden, NotFound, Conflict, AccessError, AccessRefused, AccessUnreachable];
const isPlain = (e: unknown): e is Error => isOurs(e) || PLAIN.some((kind) => e instanceof kind);

export const forPerson = (e: unknown): string => (isPlain(e) ? e.message : SORRY);
/** To keep with the memory. Without their words, which may quote a turn that is erased one day. */
export const forLater = (e: unknown): string => (isOurs(e) ? e.ours : forPerson(e));
export function forLog(e: unknown): string {
  if (isOurs(e)) return e.ours;
  if (isPlain(e)) return e.message;
  const frames = e instanceof Error ? (e.stack ?? '').replace(e.message, () => '').split('\n').filter((line) => line.startsWith('    at ')) : [];
  return [kindOf(e), ...frames].join('\n');
}
/** Such as "TypeError, ECONNREFUSED": a failed connection says why only in its cause. */
function kindOf(e: unknown): string {
  if (!(e instanceof Error)) return typeof e;
  const why = ['reason' in e && e.reason, 'code' in e && e.code].find((word) => typeof word === 'string' && /^\w{1,40}$/.test(word));
  return `${e.name}${why ? ` ${String(why)}` : ''}${e.cause === undefined ? '' : `, ${kindOf(e.cause)}`}`;
}

/** Whoever reads the log may use any logger, so what failed is put into our own words here, and is never handed on whole. */
export const logFailure = (what: string, cause: Cause.Cause<unknown>) => Effect.logWarning(`${what}: ${forLog(Cause.squash(cause))}`);

/** For work that nobody waits for: whatever goes wrong is in the log, and there is no answer. */
export const orLogged = <A, E, R>(what: string, work: Effect.Effect<A, E, R>) => Effect.flatMap(Effect.exit(work), (exit) =>
  (Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.as(logFailure(what, exit.cause), null)));

/** Writes to the log of the server: our words, and of what failed no more than `forLog` says. */
export const logTo = (line: (text: string, at: Date) => void) => Logger.layer([Logger.make(({ message, cause, date }) => {
  const said = [message].flat().filter((part) => typeof part === 'string').join(' ');
  line(cause.reasons.length ? `${said}: ${forLog(Cause.squash(cause))}` : said, date);
})]);
