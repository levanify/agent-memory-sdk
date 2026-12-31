/** One user's burst may fill a queue of its own, not the database connections everyone shares. */
import { makeLanes } from '@agent-kit/product/effect';
import { Effect } from 'effect';
import { Busy } from '../errors.js';

/** Fewer than the database pool, so that one user cannot hold all of it. */
const MAX_AT_ONCE = 4;
const MAX_WAITING = 60;

export function linesOfUsers() {
  const lanes = makeLanes(MAX_AT_ONCE);
  const here = new Map<string, number>();
  const enter = (userId: string) => Effect.suspend(() => {
    const others = here.get(userId) ?? 0;
    if (others >= MAX_AT_ONCE + MAX_WAITING) return Effect.fail(new Busy({ message: 'Too many requests at once. Try again in a moment.' }));
    here.set(userId, others + 1);
    return Effect.void;
  });
  const leave = (userId: string) => Effect.sync(() => {
    const others = (here.get(userId) ?? 1) - 1;
    if (others) here.set(userId, others); else here.delete(userId);
  });
  return <A, E, R>(userId: string, work: Effect.Effect<A, E, R>) => Effect.acquireUseRelease(enter(userId), () => lanes.in(userId, work), () => leave(userId));
}
