/** Memories, and the agents connected to each. Runs before a request's user is known, so as the database owner. */
import { randomUUID } from 'node:crypto';
import { readOrThrow } from '../input.js';
import { ClientChange, DEFAULT_SPACE, MemoryError, type Channel, type Client, type Role, type Scope } from '../types.js';
import type { Db } from './db.js';
import { oneWriter } from './facts.js';
import { settleMuted } from './muting.js';
import type { Whose } from './whose.js';

/** Who is asking. Everything the engine allows or refuses follows from this. */
export interface Principal {
  /** The memory: one person's, alone or in one organization. */
  userId: string;
  clientId: string;
  delegated?: boolean;
  role: Role;
  channel: Channel;
  scopes: readonly Scope[];
  platform: string;
  writeSpace: string;
  /** null: every space. Only the owner has that. */
  readSpaces: string[] | null;
}

/** An agent as it introduces itself. `name` and `platform` count the first time it comes; the user can change the name. */
export interface Caller { delegated?: boolean; id: string; name: string; platform: string; channel: 'hook' | 'mcp'; scopes: readonly Scope[] }

interface ClientRow {
  id: string; user_id: string; agent: string | null; name: string; platform: string;
  write_space: string; read_spaces: string[]; created_at: Date; last_seen_at: Date | null; muted_at: Date | null;
}
const toClient = (r: ClientRow): Client => ({
  id: r.id, name: r.name, platform: r.platform, writeSpace: r.write_space, readSpaces: r.read_spaces,
  createdAt: r.created_at.toISOString(), lastSeenAt: r.last_seen_at?.toISOString() ?? null, mutedAt: r.muted_at?.toISOString() ?? null,
});

const LAST_SEEN_EVERY_MS = 60_000;

const readClientChange = readOrThrow(ClientChange);

export class Connections {
  constructor(private readonly db: Db) {}

  /** The user in person. */
  async forPerson(whose: Whose): Promise<Principal> {
    const userId = await this.memoryOf(whose);
    const row = await this.client(userId, null, { name: 'You', platform: 'agent-memory' });
    return { userId, clientId: row.id, role: 'owner', channel: 'owner', scopes: ['read', 'write'], platform: row.platform, writeSpace: DEFAULT_SPACE, readSpaces: null };
  }

  /** An agent that the user allowed. Its spaces, and whether it is muted, are the user's choice here. */
  async forAgent(whose: Whose, agent: Caller): Promise<Principal> {
    const userId = await this.memoryOf(whose);
    const row = await this.client(userId, agent.id, agent);
    if (agent.delegated && row.muted_at) throw new MemoryError('forbidden', 'The user muted this connection.');
    if (!row.last_seen_at || Date.now() - row.last_seen_at.getTime() > LAST_SEEN_EVERY_MS) {
      await this.db.admin.query('update clients set last_seen_at = now() where id = $1', [row.id]);
    }
    return { userId, clientId: row.id, ...(agent.delegated && { delegated: true }), role: 'agent', channel: agent.channel, scopes: agent.scopes, platform: row.platform, writeSpace: row.write_space, readSpaces: row.read_spaces };
  }

  /** The other way round, for work that starts from what is stored. */
  async whose(userId: string): Promise<Whose | null> {
    return (await this.db.admin.query<Whose>('select person, organization from users where id = $1', [userId])).rows[0] ?? null;
  }

  async list(userId: string): Promise<Client[]> {
    return (await this.db.admin.query<ClientRow>('select * from clients where user_id = $1 and agent is not null order by created_at', [userId])).rows.map(toClient);
  }

  async update(userId: string, id: string, input: ClientChange): Promise<Client> {
    const change = readClientChange(input);
    const { rows } = await this.db.admin.query<ClientRow>(
      `update clients set name = coalesce($3, name), write_space = coalesce($4, write_space), read_spaces = coalesce($5::text[], read_spaces),
         muted_at = case when $6::boolean is null then muted_at when $6 then coalesce(muted_at, now()) else null end
       where user_id = $1 and id::text = $2 and agent is not null returning *`,
      [userId, id, change.name ?? null, change.writeSpace ?? null, change.readSpaces ?? null, change.muted ?? null]);
    if (!rows[0]) throw new MemoryError('not_found', 'No such connection.');
    if (change.muted !== undefined) await this.settle(userId, change.muted ? id : null);
    return toClient(rows[0]);
  }

  /** Memories in which somebody is muted, brought to what muting means now. Older versions left more behind. */
  async settleAll(): Promise<void> {
    for (const { user_id } of (await this.db.admin.query<{ user_id: string }>('select distinct user_id from clients where muted_at is not null')).rows) await this.settle(user_id);
  }
  private async settle(userId: string, added: string | null = null): Promise<void> {
    const muted = (await this.db.admin.query<{ id: string }>('select id::text from clients where user_id = $1 and muted_at is not null', [userId])).rows.map((r) => r.id);
    await this.db.asUser(userId, async (sql) => { await oneWriter(sql, userId); await settleMuted(sql, userId, muted, added); });
  }

  /** Everything in one memory, gone. The foreign keys take it with them. */
  async erase(userId: string): Promise<void> {
    await this.db.admin.query('delete from users where id = $1', [userId]);
  }

  /** Made when somebody first comes. Two requests may be first at once. */
  private async memoryOf({ person, organization }: Whose): Promise<string> {
    const find = async () => (await this.db.admin.query<{ id: string }>('select id from users where person = $1 and organization is not distinct from $2', [person, organization])).rows[0]?.id;
    const known = await find();
    if (known) return known;
    await this.db.admin.query('insert into users (id, person, organization) values ($1, $2, $3) on conflict do nothing', [randomUUID(), person, organization]);
    return (await find())!;
  }

  private async client(userId: string, agent: string | null, { name, platform }: { name: string; platform: string }): Promise<ClientRow> {
    const find = async () => (await this.db.admin.query<ClientRow>('select * from clients where user_id = $1 and agent is not distinct from $2', [userId, agent])).rows[0];
    const known = await find();
    if (known) return known;
    await this.db.admin.query(
      'insert into clients (id, user_id, agent, name, platform, write_space, read_spaces) values ($1, $2, $3, $4, $5, $6, array[$6]) on conflict do nothing',
      [randomUUID(), userId, agent, name, platform, DEFAULT_SPACE]);
    return (await find())!;
  }
}
