/** Everything a running server needs, wired together, plus the one background loop. */
import { Database } from '@agent-kit/database/effect';
import { Context, Effect, Fiber, Layer, Schedule, Semaphore } from 'effect';
import { DEFAULT_MONTHLY_TOKENS, DEFAULT_PRICE } from '../settings.js';
import type { Stats } from '../types.js';
import { settleAll, type Principal } from './connections.js';
import { admin, asUser, query } from './db.js';
import { distil, due, type DistillOptions } from './distill.js';
import { memoryOf } from './engine.js';
import { builtIn, embedRows, floorOf } from './meaning.js';
import { logFailure } from './problem.js';
import type { Distils, Embeds, Rereads } from './models.js';
import type { Directory } from './whose.js';

export interface MemoriesOptions {
  /** Unset: no distilling. */
  readonly distiller?: Distils | undefined;
  readonly embedder?: Embeds | undefined;
  /** Reads the best results of a search again. See core/cross-encoder.ts for the one that runs on this machine. Unset: none. */
  readonly reranker?: Rereads | undefined;
  /** Model tokens one memory may spend per month; null for no limit. */
  readonly monthlyTokenLimit?: number | null | undefined;
  /** Says whether somebody still has the memory that work in the background is for, and holds the credits it costs. */
  readonly people: Directory;
  /** Credits for a million model tokens, where work costs credits. */
  readonly price?: DistillOptions['price'] | undefined;
}

const TICK = '60 seconds';
const EMBED_BATCH = 64;
const USERS_AT_ONCE = 4;

const make = Effect.fnUntraced(function* ({ distiller = undefined, embedder = builtIn, reranker = undefined, people, ...options }: MemoriesOptions) {
  const db = yield* Database;
  const here = Effect.provideService(Database, db);
  const limits: DistillOptions = { people, price: options.price ?? DEFAULT_PRICE, monthlyTokenLimit: options.monthlyTokenLimit === undefined ? DEFAULT_MONTHLY_TOKENS : options.monthlyTokenLimit };
  // Vectors from different models cannot be compared, so a change of model starts them over.
  for (const table of ['events', 'facts']) yield* admin.query(`update ${table} set embedding = null, embedding_model = null where embedding_model <> $1`, [embedder.name]);
  yield* settleAll;
  const models = { embedder, floor: yield* floorOf(embedder), reranker: reranker ?? null };
  const distilled = distiller && distil(distiller, limits);

  /** Give rows their vectors that were not given one while saving. Two workers doing the same row waste a little and break nothing. */
  const embedPending = Effect.gen(function* () {
    let done = 0;
    for (let n = 0; (n = yield* embedRows(admin.query, embedder, EMBED_BATCH)); done += n);
    return done;
  }).pipe(here);

  const distilOne = Effect.fnUntraced(function* (work: NonNullable<typeof distilled>, userId: string) {
    const r = yield* work(userId).pipe(Effect.catchCause((cause) => Effect.as(logFailure(`distilling failed for user ${userId}, will retry`, cause), null)));
    if (r?.events) yield* Effect.logInfo(`distilled ${r.events} turns into ${r.facts} facts for user ${userId}`);
  });
  const tick = Effect.gen(function* () {
    yield* embedPending.pipe(Effect.catchCause((cause) => logFailure('embedding failed, will retry', cause)));
    if (distilled) yield* Effect.forEach(yield* due(), (userId) => distilOne(distilled, userId), { concurrency: USERS_AT_ONCE, discard: true });
  }).pipe(here);
  // A round that has begun is finished, also when the program stops: the lease on a memory would keep others from it.
  const rounds = yield* Semaphore.make(1);
  yield* Effect.addFinalizer(() => rounds.withPermit(Effect.void));
  const round = Effect.flatMap(Effect.forkDetach(rounds.withPermit(tick)), Fiber.join);

  return {
    memory: (who: Principal) => memoryOf(db, models, who),
    canDistil: distilled !== undefined,
    /** Distil one memory's pending turns now. Null when there is no model, or somebody else is at it. */
    distil: (userId: string) => (distilled ? distilled(userId).pipe(here) : Effect.succeed(null)),
    /** One round of the background work. Any number of processes may do this at once; the database keeps them apart. */
    tick,
    /** Round after round, at once and then every minute: after an upgrade there may be a whole history to give vectors to. */
    work: round.pipe(Effect.catchCause((cause) => logFailure('background work failed', cause)), Effect.repeat(Schedule.windowed(TICK))),
    embedPending,
    stats: (userId: string) => stats(userId, { distiller, embedder, reranker, monthlyTokenLimit: limits.monthlyTokenLimit }).pipe(here),
  };
});

const stats = Effect.fn('Memories.stats')(function* (userId: string, { distiller, embedder, reranker, monthlyTokenLimit }: { distiller: Distils | undefined; embedder: Embeds; reranker: Rereads | undefined; monthlyTokenLimit: number | null }) {
  const { events, facts, platforms, usage } = yield* asUser(userId)(Effect.gen(function* () {
    const ask = <T extends object>(text: string) => Effect.map(query<T>(text, [userId]), ({ rows }) => rows);
    const [events] = yield* ask<{ n: number; sessions: number; pending: number }>(
      'select count(*)::int as n, count(distinct (platform, session))::int as sessions, count(*) filter (where distilled_at is null)::int as pending from events where user_id = $1');
    const facts = yield* ask<{ status: keyof Stats['facts']; n: number }>('select status, count(*)::int as n from facts where user_id = $1 group by status');
    const platforms = yield* ask<{ platform: string; events: number; last_at: Date }>('select platform, count(*)::int as events, max(at) as last_at from events where user_id = $1 group by platform order by 2 desc');
    const [usage] = yield* ask<{ calls: number; i: number; o: number }>(`select calls, input_tokens::float as i, output_tokens::float as o from model_usage where user_id = $1 and month = date_trunc('month', now())::date`);
    return { events, facts, platforms, usage };
  }));
  const [work] = (yield* admin.query<{ last_error: string | null }>('select last_error from distilling where user_id = $1', [userId])).rows;
  const answer: Stats = {
    events: events?.n ?? 0, sessions: events?.sessions ?? 0, pending: events?.pending ?? 0,
    facts: { active: 0, superseded: 0, disputed: 0, archived: 0, ...Object.fromEntries(facts.map((f) => [f.status, f.n])) },
    platforms: platforms.map((p) => ({ platform: p.platform, events: p.events, lastAt: p.last_at.toISOString() })),
    llm: { model: distiller?.name ?? null, monthCalls: usage?.calls ?? 0, monthInputTokens: usage?.i ?? 0, monthOutputTokens: usage?.o ?? 0, monthTokenLimit: monthlyTokenLimit, lastError: work?.last_error ?? null },
    embeddings: { model: embedder.name },
    reranker: reranker ? { model: reranker.name, ready: reranker.isReady() } : null,
  };
  return answer;
});

/** All memories of a server. What one agent may do with one of them is in `memory`. */
export class Memories extends Context.Service<Memories, Effect.Success<ReturnType<typeof make>>>()('agent-memory/Memories') {
  static readonly layer = (options: MemoriesOptions) => Layer.effect(Memories, make(options));
}
