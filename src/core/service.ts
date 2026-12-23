/** Everything a running server needs, wired together, plus the one background loop. */
import type { Stats } from '../types.js';
import { Accounts, type Principal } from './accounts.js';
import { openDb, type Db } from './db.js';
import { DistillWorker, type DistillResult } from './distill.js';
import { Memory } from './engine.js';
import { distillerFrom, embedderFrom, RejectedInput, type Distiller, type Embedder } from './models.js';

export interface ServiceOptions {
  database: string;
  /** See core/models.ts for the forms. Unset: no distilling. */
  distiller?: Distiller | string;
  embedder?: Embedder | string;
  /** Model tokens one user may spend per month; null for no limit. */
  monthlyTokenLimit?: number | null;
}

export const DEFAULT_MONTHLY_TOKENS = 5_000_000;
const TICK_MS = 60_000;
const EMBED_BATCH = 64;
const USERS_AT_ONCE = 4;

export class Service {
  readonly accounts: Accounts;
  private timer?: NodeJS.Timeout;
  private working?: Promise<void>;

  private constructor(readonly db: Db, private readonly distiller: Distiller | null, private readonly embedder: Embedder | null, private readonly monthlyTokenLimit: number | null) {
    this.accounts = new Accounts(db);
  }

  static async open(o: ServiceOptions): Promise<Service> {
    const distiller = typeof o.distiller === 'object' ? o.distiller : distillerFrom(o.distiller);
    const embedder = typeof o.embedder === 'object' ? o.embedder : embedderFrom(o.embedder);
    const db = await openDb(o.database);
    // Vectors from different models cannot be compared, so a change of model starts them over.
    if (embedder) for (const t of ['events', 'facts']) await db.admin.query(`update ${t} set embedding = null, embedding_model = null where embedding_model <> $1`, [embedder.name]);
    return new Service(db, distiller, embedder, o.monthlyTokenLimit === undefined ? DEFAULT_MONTHLY_TOKENS : o.monthlyTokenLimit);
  }

  memory(who: Principal): Memory { return new Memory(this.db, this.embedder, who); }

  get canDistil(): boolean { return this.distiller !== null; }
  private worker(): DistillWorker | null { return this.distiller && new DistillWorker(this.db, this.distiller, { monthlyTokenLimit: this.monthlyTokenLimit }); }

  /** Distil one user's pending turns now. */
  async distil(userId: string): Promise<DistillResult | null> { return (await this.worker()?.run(userId)) ?? null; }

  /** Run the background work. Any number of processes may do this at once; the database keeps them apart. */
  startWorker(log: (message: string) => void): void {
    this.timer = setInterval(() => {
      this.working ??= this.tick(log).catch((e: Error) => log(`background work failed: ${e.message}`)).finally(() => { this.working = undefined; });
    }, TICK_MS);
    this.timer.unref();
  }

  async tick(log: (message: string) => void = () => {}): Promise<void> {
    await this.accounts.prune();
    await this.embedPending().catch((e: Error) => log(`embedding failed, will retry: ${e.message}`));
    const worker = this.worker();
    if (!worker) return;
    const users = await worker.due();
    await Promise.all(Array.from({ length: USERS_AT_ONCE }, async () => {
      for (let u = users.shift(); u; u = users.shift()) {
        const r = await worker.run(u).catch((e: Error) => { log(`distilling failed for user ${u}, will retry: ${e.message}`); return null; });
        if (r?.events) log(`distilled ${r.events} turns into ${r.facts} facts for user ${u}`);
      }
    }));
  }

  /** Give new rows their vectors. Two workers doing the same row waste a little and break nothing. */
  async embedPending(): Promise<number> {
    if (!this.embedder) return 0;
    let done = 0;
    for (const [table, text, time] of [['facts', 'text', 'created_at'], ['events', `left(user_text, 4000) || E'\\n' || left(assistant_text, 4000)`, 'received_at']] as const) {
      for (;;) {
        const { rows } = await this.db.admin.query<{ user_id: string; id: string; body: string; text_hash: string }>(
          `select user_id::text, id, ${text} as body, text_hash from ${table} where embedding_model is null order by ${time} limit ${EMBED_BATCH}`);
        if (!rows.length) break;
        const vectors = await this.vectors(rows.map((r) => r.body));
        await this.db.admin.query(
          `update ${table} t set embedding = v.vec::vector, embedding_model = $5 from unnest($1::uuid[], $2::text[], $3::text[], $4::text[]) as v(user_id, id, hash, vec)
            where t.user_id = v.user_id and t.id = v.id and t.text_hash = v.hash`,
          [rows.map((r) => r.user_id), rows.map((r) => r.id), rows.map((r) => r.text_hash), vectors.map((v) => v && `[${v.join(',')}]`), this.embedder.name]);
        done += rows.length;
      }
    }
    return done;
  }

  /** One text the provider will not take must not hold up everyone else's, so it goes without a vector. */
  private async vectors(texts: string[]): Promise<(number[] | null)[]> {
    try { return await this.embedder!.embed(texts); } catch (e) {
      if (!(e instanceof RejectedInput)) throw e;
      if (texts.length === 1) return [null];
      const half = Math.ceil(texts.length / 2);
      return [...await this.vectors(texts.slice(0, half)), ...await this.vectors(texts.slice(half))];
    }
  }

  async stats(userId: string): Promise<Stats> {
    const one = async <T>(text: string): Promise<T[]> => (await this.db.admin.query<T>(text, [userId])).rows;
    const [events] = await one<{ n: number; sessions: number; pending: number }>(
      `select count(*)::int as n, count(distinct (platform, session))::int as sessions, count(*) filter (where distilled_at is null)::int as pending from events where user_id = $1`);
    const facts = await one<{ status: keyof Stats['facts']; n: number }>('select status, count(*)::int as n from facts where user_id = $1 group by status');
    const platforms = await one<{ platform: string; events: number; last_at: Date }>('select platform, count(*)::int as events, max(at) as last_at from events where user_id = $1 group by platform order by 2 desc');
    const [usage] = await one<{ calls: number; i: number; o: number }>(`select calls, input_tokens::float as i, output_tokens::float as o from model_usage where user_id = $1 and month = date_trunc('month', now())::date`);
    const [work] = await one<{ last_error: string | null }>('select last_error from distilling where user_id = $1');
    return {
      events: events!.n, sessions: events!.sessions, pending: events!.pending,
      facts: { active: 0, superseded: 0, disputed: 0, archived: 0, ...Object.fromEntries(facts.map((f) => [f.status, f.n])) },
      platforms: platforms.map((p) => ({ platform: p.platform, events: p.events, lastAt: p.last_at.toISOString() })),
      llm: { model: this.distiller?.name ?? null, monthCalls: usage?.calls ?? 0, monthInputTokens: usage?.i ?? 0, monthOutputTokens: usage?.o ?? 0, monthTokenLimit: this.monthlyTokenLimit, lastError: work?.last_error ?? null },
      embeddings: { model: this.embedder?.name ?? null },
    };
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.working;
    await this.db.close();
  }
}
