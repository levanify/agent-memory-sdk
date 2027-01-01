/**
 * For running memory inside your own Node program instead of beside it, with promises. This is the one place where they meet
 * effects; a program that is written with Effect takes `Memories` and `memoryApp` from effect.ts.
 */
import type { People as PeopleOfPromises } from '@agent-access/client';
import { layerFrom, People } from '@agent-access/client/effect';
import { Database, type DatabaseNotOpened, type DatabaseUnavailable } from '@agent-kit/database/effect';
import { type Bridge, bridge, type Route, webHandler } from '@agent-kit/product/effect';
import { Context, Effect, Fiber, Layer, Stream } from 'effect';
import * as connections from './core/connections.js';
import type { Principal } from './core/connections.js';
import { databaseAt, type Value } from './core/db.js';
import { bring, type Distiller, type Embedder, modelsFrom, type Reranker } from './core/models.js';
import { logTo } from './core/problem.js';
import { Memories, type MemoriesOptions } from './core/service.js';
import type { Whose } from './core/whose.js';
import { SCOPES } from './server/callers.js';
import { memoryApp } from './server/http.js';
import { readProviders } from './settings.js';
import type { ClientChange, Given } from './types.js';

type Log = (message: string) => void;

export interface ServiceOptions {
  /** Where it is, or one that is open already. */
  database: string | Layer.Layer<Database, DatabaseNotOpened | DatabaseUnavailable>;
  /** Most connections to a Postgres server at once. 5 if not set. */
  pool?: number | undefined;
  /** See core/models.ts for the forms. Unset: no distilling. */
  distiller?: Distiller | string | undefined;
  embedder?: Embedder | string | undefined;
  /** Reads the best results of a search again. See core/cross-encoder.ts for the one that runs on this machine. Unset: none. */
  reranker?: Reranker | undefined;
  /** Model tokens one memory may spend per month; null for no limit. */
  monthlyTokenLimit?: number | null | undefined;
  /** Says whether somebody still has the memory that work in the background is for, and holds the credits it costs. */
  people: Pick<PeopleOfPromises, 'identity' | 'roleOf' | 'credits'>;
  /** Credits for a million model tokens, where work costs credits. */
  price?: MemoriesOptions['price'];
}

const named = (model: object | string | undefined) => (typeof model === 'string' ? model : undefined);
const layerOf = ({ database, pool, distiller, embedder, reranker, people, monthlyTokenLimit, price }: ServiceOptions) => Layer.unwrap(Effect.gen(function* () {
  const models = yield* modelsFrom({ llm: named(distiller), embed: named(embedder) }, readProviders());
  // Nobody signs in to the work in the background, so it is asked nothing else.
  const never = () => Promise.reject(new Error('The work in the background does not ask this.'));
  const directory: PeopleOfPromises = {
    kind: 'access', credits: people.credits, passes: null, identity: (person) => people.identity(person), roleOf: (item, identity) => people.roleOf(item, identity),
    rules: never, call: never, handle: never, who: never, agent: never, connecting: never, ask: () => new Response(null, { status: 401 }), record: () => {}, recorded: () => Promise.resolve(),
  };
  return Layer.unwrap(Effect.map(People, (asked) => Memories.layer({
    people: asked, monthlyTokenLimit, price,
    distiller: typeof distiller === 'object' ? bring.distiller(distiller) : models.distiller,
    embedder: typeof embedder === 'object' ? bring.embedder(embedder) : models.embedder,
    reranker: reranker && bring.reranker(reranker),
  }))).pipe(Layer.provide(layerFrom(directory, SCOPES)), Layer.provideMerge(typeof database === 'string' ? databaseAt(database, { pool }) : database));
}));

type Run = <A, E>(work: Effect.Effect<A, E, Memories | Database>) => Promise<A>;
/** The same function, with a promise. */
const promised = (run: Run) => <Given extends unknown[], A, E>(work: (...given: Given) => Effect.Effect<A, E, Memories | Database>) => (...given: Given): Promise<A> => run(Effect.suspend(() => work(...given)));

function memoryWith(run: Run, memory: ReturnType<Memories['Service']['memory']>) {
  const as = promised(run);
  return {
    who: memory.who,
    ingest: as(memory.ingest), remember: as(memory.remember), archive: as(memory.archive), revise: as(memory.revise),
    brief: as(memory.brief), recall: as(memory.recall), open: as(memory.open), facts: as(memory.facts), sessions: as(memory.sessions), session: as(memory.session),
    eraseEvents: as(memory.eraseEvents), eraseFact: as(memory.eraseFact), restore: as(memory.restore), exportMarkdown: as(memory.exportMarkdown),
    exportLines: (): AsyncIterable<string> => Stream.toAsyncIterableWith(Stream.unwrap(memory.exportLines), Context.empty()),
  };
}
export type Memory = ReturnType<typeof memoryWith>;

type Sql = Pick<Database['Service']['promises'], 'query'>;
export interface OpenDatabase {
  readonly admin: Sql;
  readonly adminTx: <T>(work: (sql: Sql) => Promise<T>) => Promise<T>;
  readonly asUser: <T>(userId: string, work: (sql: Sql) => Promise<T>) => Promise<T>;
  readonly close: () => Promise<void>;
}

export class Service {
  /** The memories and their database, for a program that also has parts with Effect. */
  readonly bridge: Bridge<Memories | Database, unknown>;
  readonly connections;
  /** The database itself. `admin` sees everybody, and `asUser` one memory only. */
  readonly db: OpenDatabase;
  private working: Fiber.Fiber<unknown, unknown> | undefined;

  private constructor(made: Bridge<Memories | Database, unknown>, private readonly memories: Memories['Service'], database: Database['Service']) {
    this.bridge = made;
    const as = promised(made.run);
    this.connections = {
      forPerson: as(connections.forPerson), forAgent: as(connections.forAgent), whose: as(connections.whose), list: as(connections.list),
      update: as((userId: string, id: string, change: Given<ClientChange>) => connections.update(userId, id, change)), settleAll: as(() => connections.settleAll), erase: as(connections.erase),
    };
    const { promises } = database;
    // As the rest, so that closing waits for these too.
    const awaited = <T>(ask: () => Promise<T>) => made.run(Effect.promise(ask));
    this.db = {
      admin: { query: <T extends object = Record<string, unknown>>(text: string, values?: readonly Value[]) => awaited(() => promises.query<T>(text, values)) },
      adminTx: (work) => awaited(() => promises.transaction(work)),
      asUser: <T>(userId: string, work: (sql: Sql) => Promise<T>) => awaited(() => promises.transaction(work, { as: { role: 'agent_memory_app', settings: { 'app.user_id': userId } } })),
      close: () => this.close(),
    };
  }

  static open(options: ServiceOptions): Promise<Service> {
    const made = bridge(layerOf(options));
    return made.run(Effect.gen(function* () { return new Service(made, yield* Memories, yield* Database); }));
  }

  memory(who: Principal): Memory { return memoryWith(this.bridge.run, this.memories.memory(who)); }

  get canDistil(): boolean { return this.memories.canDistil; }
  /** Distil one memory's pending turns now. */
  distil(userId: string) { return this.bridge.run(this.memories.distil(userId)); }

  /** Run the background work. Any number of processes may do this at once; the database keeps them apart. */
  startWorker(log: Log): void { this.working = this.bridge.runtime.runFork(this.memories.work.pipe(Effect.provide(logTo(log)))); }
  /** One round of it. */
  tick(log: Log = () => {}): Promise<void> { return this.bridge.run(this.memories.tick.pipe(Effect.provide(logTo(log)))); }
  embedPending(): Promise<number> { return this.bridge.run(this.memories.embedPending); }
  stats(userId: string) { return this.bridge.run(this.memories.stats(userId)); }

  /** Waits for the round of background work that has begun, but about ten seconds at most. */
  close(): Promise<void> {
    return Effect.runPromise(this.working ? Fiber.interrupt(this.working) : Effect.void).then(() => this.bridge.close());
  }
}
export type { Whose };

export interface HttpOptions {
  service: Service;
  /** Public address without a trailing slash, for example https://memory.example.com. */
  origin: string;
  webDir: string;
  /** Who people and agents are. The same as the service was opened with, and made for `origin` and `{origin}/mcp`. */
  people: PeopleOfPromises;
  log?: Log | undefined;
}

/** Everything that answers over HTTP: `fetch` takes a web `Request`, and `request` what `fetch` of a browser takes. */
export const createApp = ({ service, origin, webDir, people, log = () => {} }: HttpOptions) => service.bridge.run(Effect.gen(function* () {
  const app = yield* memoryApp({ origin, webDir });
  const answer = yield* webHandler(app);
  const listed = ({ methods, path }: Pick<Route, 'methods' | 'path'>) => (methods.length > 1 ? ['ALL'] : methods).map((method) => ({ method, path }));
  return {
    fetch: (request: Request): Promise<Response> => answer(request),
    request: (input: string | URL | Request, init?: RequestInit): Promise<Response> => answer(input instanceof Request ? input : new Request(new URL(input, origin), init)),
    routes: [...app.open ?? [], ...app.routes].flatMap(listed),
  };
}).pipe(Effect.provide([layerFrom(people, SCOPES), logTo(log)])));
