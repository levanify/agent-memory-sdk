/** Runs the server until it is told to stop. Settings come from the environment; see docs/self-hosting.md. */
import { layer as peopleFromSettings, layerJustMe, People } from '@agent-access/client/effect';
import { handlerOf } from '@agent-kit/product/effect';
import { serve } from '@agent-kit/product/effect/node';
import { Cause, ConfigProvider, Deferred, Effect, Exit, Fiber, Layer, Redacted, Schema, Scope } from 'effect';
import { fileURLToPath } from 'node:url';
import { crossEncoder } from '../core/cross-encoder.js';
import { databaseAt } from '../core/db.js';
import { modelsFrom } from '../core/models.js';
import { logTo } from '../core/problem.js';
import { Memories } from '../core/service.js';
import { readProviders, readSettings, type ServerSettings } from '../settings.js';
import { SCOPES } from './callers.js';
import { memoryApp } from './http.js';

export interface Defaults {
  readonly database: string;
  readonly models: string;
  /** The key of whoever runs this on their own computer, where nobody else is to be told apart. */
  readonly ownerKey: () => string;
}

/** A model call can take minutes. Its lease runs out by itself, so there is no need to wait for it. */
const LONGEST_STOP = '8 seconds';
const KINDS = { access: 'Agent Access', me: 'one, with the owner key', host: 'from the host app' };
class NotStarted extends Schema.TaggedError<NotStarted, { readonly brand: unique symbol }>()('NotStarted', { message: Schema.String }) {}

/** Who people are, as the settings choose it. */
export const peopleOf = ({ people, origin }: Pick<ServerSettings, 'people' | 'origin'>, ownerKey: Defaults['ownerKey']) => {
  const about = { project: 'memory', origin, resource: `${origin}/mcp`, scopes: SCOPES };
  if (!people) return Layer.unwrap(Effect.sync(() => layerJustMe({ ...about, ownerKey: Redacted.make(ownerKey()) })));
  return peopleFromSettings(about).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: Object.fromEntries(Object.entries(people).flatMap(([name, value]) => (value ? [[name, value]] : []))) }))));
};

/** Everything behind the port. */
const memories = (s: ServerSettings, env: NodeJS.ProcessEnv) => Layer.unwrap(Effect.gen(function* () {
  const { distiller, embedder } = yield* modelsFrom(s, yield* readProviders(env));
  const people = yield* People;
  const reranker = s.rerankFolder ? yield* crossEncoder({ folder: s.rerankFolder, environment: env }) : undefined;
  return Memories.layer({ people, distiller, embedder, reranker, monthlyTokenLimit: s.monthlyTokenLimit, price: s.price });
})).pipe(Layer.provideMerge(databaseAt(s.database, { pool: s.pool })));

const told = Effect.callback<void>((resume) => { for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resume(Effect.void)); });

const server = Effect.fnUntraced(function* (env: NodeJS.ProcessEnv, defaults: Defaults, ready: (settings: ServerSettings) => void) {
  const s = yield* readSettings(env, defaults);
  const behind = yield* Scope.make();
  const people = yield* Layer.buildWithScope(peopleOf(s, defaults.ownerKey), behind);
  // Take the port first: a second copy leaves at once, and callers wait for the database instead of failing.
  const port = yield* Scope.make();
  const answer = yield* Deferred.make<(request: Request, peer?: string) => Effect.Effect<Response>>();
  yield* serve({ routes: [], maxBytes: Infinity, missing: ({ request, peer }) => Effect.flatMap(Deferred.await(answer), (handle) => handle(request, peer)) }, { port: s.port, host: s.host }).pipe(
    Scope.provide(port),
    Effect.mapError(({ cause }) => new NotStarted({ message: isTaken(cause) ? `Port ${s.port} is in use. Is agent-memory already running?` : cause instanceof Error ? cause.message : String(cause) })));

  yield* Effect.gen(function* () {
    const services = yield* Layer.buildWithScope(memories(s, env), behind);
    const all = yield* Effect.context<People>();
    const app = yield* memoryApp({ origin: s.origin, webDir: fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../../web' : '../web', import.meta.url)) });
    const handle = handlerOf(app);
    yield* Deferred.succeed(answer, (request, peer) => handle(request, peer).pipe(Effect.provide(services), Effect.provide(all)));
    yield* Effect.flatMap(Memories, ({ work }) => Effect.forkIn(work, behind)).pipe(Effect.provide(services));
  }).pipe(
    Effect.provide(people),
    // The open port would keep the process alive, and whatever watches over it would not start it again.
    Effect.catchCause((cause) => { const e = Cause.squash(cause); return Effect.andThen(Effect.logError(`could not start: ${e instanceof Error ? e.message : String(e)}`), Effect.sync(() => process.exit(1))); }));

  ready(s);
  const { kind } = yield* Effect.provide(People, people);
  yield* Effect.logInfo(`agent-memory is running at ${s.origin} (listening on ${s.host}:${s.port}; distilling: ${s.llm ?? 'off'}; search by meaning: ${s.embed ?? 'built in'}; reranking: ${s.rerankFolder ? 'on' : 'off'}; people: ${KINDS[kind]})`);

  yield* told;
  yield* Effect.logInfo('stopping');
  // What was asked before is answered, and then the rest can close.
  yield* Effect.andThen(Scope.close(port, Exit.void), Scope.close(behind, Exit.void)).pipe(Effect.forkDetach, Effect.flatMap((closing) => Effect.timeoutOption(Fiber.join(closing), LONGEST_STOP)));
  return process.exit(0);
});
const isTaken = (cause: unknown) => cause instanceof Error && 'code' in cause && cause.code === 'EADDRINUSE';

const log = logTo((message, at) => { process.stderr.write(`${at.toISOString()} ${message}\n`); });

/** `ready` runs once the database is open. */
export const runServer = (env: NodeJS.ProcessEnv, defaults: Defaults, ready: (settings: ServerSettings) => void = () => {}): Promise<void> => Effect.runPromise(server(env, defaults, ready).pipe(Effect.provide(log)));
