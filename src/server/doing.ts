/**
 * The one way to a memory from outside. Every door has to say what is being done, and what an agent does is reported to
 * Agent Access here, however it ends. The report never says on which record, because a memory is its person's own.
 */
import type { Done } from '@agent-access/client';
import { z } from 'zod';
import type { Memory } from '../core/engine.js';
import { wrongInput } from '../core/problem.js';
import { MemoryError } from '../types.js';

/** What an agent can decide to do, by the names of the tools. */
export type Action = 'recall' | 'remember' | 'forget';
/** What no agent decides to do: a hook sends every turn, and the rest only the person may do. */
export const UNTOLD = null;
/** Read what was sent inside `work`, so that a wrong call is reported too. */
export type Do = <T>(action: Action | typeof UNTOLD, work: (memory: Memory) => T | Promise<T>) => Promise<T>;

export const doing = (memory: Memory, tell: (done: Pick<Done, 'action' | 'outcome' | 'ms'>) => void): Do => async (action, work) => {
  const from = performance.now();
  const done = (outcome: Done['outcome']) => { if (action) tell({ action, outcome, ms: performance.now() - from }); };
  try {
    const result = await work(memory);
    done('ok');
    return result;
  } catch (e) {
    done(refusal(e) ? 'refused' : 'failed');
    throw e;
  }
};

/** What to answer when the call was wrong or not allowed. Anything else is our failure. */
export const refusal = (e: unknown): MemoryError | undefined => (e instanceof z.ZodError ? new MemoryError('invalid', wrongInput(e)) : e instanceof MemoryError ? e : undefined);
