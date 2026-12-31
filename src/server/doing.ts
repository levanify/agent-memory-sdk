/**
 * The one way to a memory from outside. Every door has to say what is being done, and what an agent does is reported to
 * Agent Access here, however it ends. The report never says on which record, because a memory is its person's own.
 */
import { isRefusal } from '@agent-kit/product/effect';
import type { Outcome } from '@agent-access/client/effect';
import { Cause, Clock, Effect, Exit } from 'effect';
import type { Memory } from '../core/engine.js';

/** What an agent can decide to do, by the names of the tools. */
export type Action = 'recall' | 'remember' | 'forget';
/** What no agent decides to do: a hook sends every turn, and the rest only the person may do. */
export const UNTOLD = null;
export interface Done { readonly action: string; readonly outcome: Outcome; readonly ms: number }
/** Read what was sent inside `work`, so that a wrong call is reported too. */
export type Do = <A, E, R>(action: Action | typeof UNTOLD, work: (memory: Memory) => Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

export const doing = (memory: Memory, tell: (done: Done) => Effect.Effect<void>): Do => Effect.fnUntraced(function* (action, work) {
  const from = yield* Clock.currentTimeNanos;
  const exit = yield* Effect.exit(work(memory));
  // When the call was wrong or not allowed it was refused. Anything else is our failure.
  const outcome = Exit.isSuccess(exit) ? 'ok' : isRefusal(Cause.squash(exit.cause)) ? 'refused' : 'failed';
  if (action) yield* tell({ action, outcome, ms: Number((yield* Clock.currentTimeNanos) - from) / 1e6 });
  return yield* exit;
});
