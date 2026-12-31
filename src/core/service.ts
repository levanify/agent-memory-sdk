/** Everything a running server needs, wired together, plus the one background loop. */
import type { Stats } from '../types.js';
import { Connections, type Principal } from './connections.js';
import { openDb, type Db, type Sql } from './db.js';
import { DEFAULT_PRICE, DistillWorker, type DistillOptions, type DistillResult } from './distill.js';
import { Memory } from './engine.js';
import { builtIn, embedRows } from './meaning.js';
import { distillerFrom, embedderFrom, type Distiller, type Embedder, type Reranker } from './models.js';
import { forLog } from './problem.js';
import type { Directory } from './whose.js';

export interface ServiceOptions {
  /** Where it is, or one that is open already. */
  database: string | Db;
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
  people: Directory;
  /** Credits for a million model tokens, where work costs credits. */
  price?: DistillOptions['price'] | undefined;
}

export const DEFAULT_MONTHLY_TOKENS = 5_000_000;
const TICK_MS = 60_000;
const EMBED_BATCH = 64;
const USERS_AT_ONCE = 4;

export class Service {
  readonly connections: Connections;
  private timer: NodeJS.Timeout | undefined;
  private working: Promise<void> | undefined;

  private constructor(readonly db: Db, private readonly distiller: Distiller | null, private readonly embedder: Embedder, private readonly reranker: Reranker | null, private readonly distilling: DistillOptions) {
    this.connections = new Connections(db);
  }

  static async open(o: ServiceOptions): Promise<Service> {
    const distiller = typeof o.distiller === 'object' ? o.distiller : distillerFrom(o.distiller);
    const embedder = typeof o.embedder === 'object' ? o.embedder : embedderFrom(o.embedder) ?? builtIn;
    const db = typeof o.database === 'string' ? await openDb(o.database, { pool: o.pool }) : o.database;
    // Vectors from different models cannot be compared, so a change of model starts them over.
    for (const t of ['events', 'facts']) await db.admin.query(`update ${t} set embedding = null, embedding_model = null where embedding_model <> $1`, [embedder.name]);
    const service = new Service(db, distiller, embedder, o.reranker ?? null, {
      people: o.people, price: o.price ?? DEFAULT_PRICE, monthlyTokenLimit: o.monthlyTokenLimit === undefined ? DEFAULT_MONTHLY_TOKENS : o.monthlyTokenLimit,
    });
    await service.connections.settleAll();
    return service;
  }

  memory(who: Principal): Memory { return new Memory(this.db, { embedder: this.embedder, reranker: this.reranker }, who); }

  get canDistil(): boolean { return this.distiller !== null; }
  private worker(): DistillWorker | null { return this.distiller && new DistillWorker(this.db, this.connections, this.distiller, this.distilling); }

  /** Distil one memory's pending turns now. */
  async distil(userId: string): Promise<DistillResult | null> { return (await this.worker()?.run(userId)) ?? null; }

  /** Run the background work. Any number of processes may do this at once; the database keeps them apart. */
  startWorker(log: (message: string) => void): void {
    const work = () => {
      this.working ??= this.tick(log).catch((e: Error) => log(`background work failed: ${forLog(e)}`)).finally(() => { this.working = undefined; });
    };
    // At once: after an upgrade there may be a whole history to give vectors to.
    work();
    this.timer = setInterval(work, TICK_MS);
    this.timer.unref();
  }

  async tick(log: (message: string) => void = () => {}): Promise<void> {
    await this.embedPending().catch((e: Error) => log(`embedding failed, will retry: ${forLog(e)}`));
    const worker = this.worker();
    if (!worker) return;
    const users = await worker.due();
    await Promise.all(Array.from({ length: USERS_AT_ONCE }, async () => {
      for (let u = users.shift(); u; u = users.shift()) {
        const r = await worker.run(u).catch((e: Error) => { log(`distilling failed for user ${u}, will retry: ${forLog(e)}`); return null; });
        if (r?.events) log(`distilled ${r.events} turns into ${r.facts} facts for user ${u}`);
      }
    }));
  }

  /** Give rows their vectors that were not given one while saving. Two workers doing the same row waste a little and break nothing. */
  async embedPending(): Promise<number> {
    let done = 0;
    for (let n = 0; (n = await embedRows(this.db.admin, this.embedder, EMBED_BATCH)); done += n);
    return done;
  }

  async stats(userId: string): Promise<Stats> {
    const ask = (sql: Sql) => async <T>(text: string): Promise<T[]> => (await sql.query<T>(text, [userId])).rows;
    const { events, facts, platforms, usage } = await this.db.asUser(userId, async (sql) => {
      const one = ask(sql);
      const [events] = await one<{ n: number; sessions: number; pending: number }>(
      `select count(*)::int as n, count(distinct (platform, session))::int as sessions, count(*) filter (where distilled_at is null)::int as pending from events where user_id = $1`);
      const facts = await one<{ status: keyof Stats['facts']; n: number }>('select status, count(*)::int as n from facts where user_id = $1 group by status');
      const platforms = await one<{ platform: string; events: number; last_at: Date }>('select platform, count(*)::int as events, max(at) as last_at from events where user_id = $1 group by platform order by 2 desc');
      const [usage] = await one<{ calls: number; i: number; o: number }>(`select calls, input_tokens::float as i, output_tokens::float as o from model_usage where user_id = $1 and month = date_trunc('month', now())::date`);
      return { events, facts, platforms, usage };
    });
    const [work] = await ask(this.db.admin)<{ last_error: string | null }>('select last_error from distilling where user_id = $1');
    return {
      events: events!.n, sessions: events!.sessions, pending: events!.pending,
      facts: { active: 0, superseded: 0, disputed: 0, archived: 0, ...Object.fromEntries(facts.map((f) => [f.status, f.n])) },
      platforms: platforms.map((p) => ({ platform: p.platform, events: p.events, lastAt: p.last_at.toISOString() })),
      llm: { model: this.distiller?.name ?? null, monthCalls: usage?.calls ?? 0, monthInputTokens: usage?.i ?? 0, monthOutputTokens: usage?.o ?? 0, monthTokenLimit: this.distilling.monthlyTokenLimit, lastError: work?.last_error ?? null },
      embeddings: { model: this.embedder.name },
      reranker: this.reranker && { model: this.reranker.name, ready: this.reranker.ready },
    };
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.working;
    await this.db.close();
  }
}
