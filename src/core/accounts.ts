/** People, their connections and tokens. Runs before a request's user is known, so as the database owner. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ClientChange, ClientInput, DEFAULT_SPACE, MemoryError, SpaceName, type Client } from '../types.js';
import type { Db, Sql } from './db.js';

/** Who is asking. Everything the engine allows or refuses follows from this. */
export interface Principal {
  userId: string;
  clientId: string;
  role: Client['role'];
  channel: Client['channel'];
  platform: string;
  writeSpace: string;
  /** null: every space. Only the owner has that. */
  readSpaces: string[] | null;
}

/** static: the owner key or a connection's key. session: the dashboard. access: given to an app through OAuth. */
export type TokenKind = 'static' | 'session' | 'access';

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const newToken = (kind: string): string => `am_${kind}_${randomBytes(32).toString('base64url')}`;

interface ClientRow {
  id: string; user_id: string; name: string; platform: string; role: Client['role']; channel: Client['channel'];
  write_space: string; read_spaces: string[]; created_at: Date; last_seen_at: Date | null; muted_at: Date | null; revoked_at: Date | null;
}
const toClient = (r: ClientRow): Client => ({
  id: r.id, name: r.name, platform: r.platform, role: r.role, channel: r.channel, writeSpace: r.write_space, readSpaces: r.read_spaces,
  createdAt: r.created_at.toISOString(), lastSeenAt: r.last_seen_at?.toISOString() ?? null,
  mutedAt: r.muted_at?.toISOString() ?? null, revokedAt: r.revoked_at?.toISOString() ?? null,
});
const toPrincipal = (r: ClientRow): Principal => ({
  userId: r.user_id, clientId: r.id, role: r.role, channel: r.channel, platform: r.platform, writeSpace: r.write_space,
  readSpaces: r.role === 'owner' ? null : r.read_spaces,
});

const SESSION_DAYS = 30;
const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 90;
const LAST_SEEN_EVERY_MS = 60_000;

export class Accounts {
  constructor(private readonly db: Db) {}

  // -- users

  /** Create a user and return their owner key. It is shown once; only its hash is kept. */
  async createUser(input: { name: string; tenantId?: string; issuer?: string; subject?: string }): Promise<{ userId: string; ownerKey: string }> {
    const ownerKey = newToken('owner');
    const userId = randomUUID();
    await this.db.adminTx(async (sql) => {
      const tenantId = input.tenantId ?? await defaultTenant(sql);
      await sql.query(
        `insert into users (id, tenant_id, name, owner_key_hash, issuer, subject) values ($1, $2, $3, $4, $5, $6)`,
        [userId, tenantId, input.name, hashToken(ownerKey), input.issuer ?? null, input.subject ?? null]);
    });
    return { userId, ownerKey };
  }

  async listUsers(): Promise<{ id: string; name: string }[]> {
    return (await this.db.admin.query<{ id: string; name: string }>('select id, name from users order by created_at')).rows;
  }

  /** A lost owner key cannot be recovered, only replaced. Old dashboard sessions end with it. */
  async replaceOwnerKey(userId: string): Promise<string> {
    const ownerKey = newToken('owner');
    await this.db.adminTx(async (sql) => {
      const { count } = await sql.query('update users set owner_key_hash = $2 where id = $1', [userId, hashToken(ownerKey)]);
      if (!count) throw new MemoryError('not_found', 'No such user.');
      await sql.query(`delete from tokens where kind = 'session' and client_id in (select id from clients where user_id = $1)`, [userId]);
    });
    return ownerKey;
  }

  /** Everything about a person, gone. The foreign keys take their memory with them. */
  async deleteUser(userId: string): Promise<void> {
    await this.db.admin.query('delete from users where id = $1', [userId]);
  }

  async userByOwnerKey(key: string): Promise<{ userId: string; name: string } | null> {
    // The key is looked up by hash, so timing reveals nothing about it.
    const { rows } = await this.db.admin.query<{ id: string; name: string }>('select id, name from users where owner_key_hash = $1', [hashToken(key)]);
    return rows[0] ? { userId: rows[0].id, name: rows[0].name } : null;
  }

  async userByIdentity(id: { issuer: string; subject: string; name?: string; email?: string }, create: boolean): Promise<{ userId: string; name: string } | null> {
    const find = async () => (await this.db.admin.query<{ id: string; name: string }>(
      'select id, name from users where issuer = $1 and subject = $2', [id.issuer, id.subject])).rows[0];
    let user = await find();
    if (!user && create) {
      await this.createUser({ name: id.name ?? id.email ?? 'New user', issuer: id.issuer, subject: id.subject })
        .catch((e: { code?: string }) => { if (e.code !== '23505') throw e; }); // two first sign-ins at once
      user = await find();
    }
    return user ? { userId: user.id, name: user.name } : null;
  }

  async userName(userId: string): Promise<string> {
    return (await this.db.admin.query<{ name: string }>('select name from users where id = $1', [userId])).rows[0]?.name ?? '';
  }

  // -- tokens

  /** Resolve a bearer token. `resource` is what an OAuth token was issued for. */
  async principal(token: string): Promise<(Principal & { kind: TokenKind; resource: string | null; appId: string | null; expiresAt: Date | null }) | null> {
    // The owner key works as a token too, so the command line needs no session of its own.
    if (token.startsWith('am_owner_')) {
      const user = await this.userByOwnerKey(token);
      if (!user) return null;
      const id = await this.db.adminTx((sql) => ownerClient(sql, user.userId, 'command line'));
      return { userId: user.userId, clientId: id, role: 'owner', channel: 'owner', platform: 'agent-memory', writeSpace: DEFAULT_SPACE, readSpaces: null, kind: 'static', resource: null, appId: null, expiresAt: null };
    }
    const { rows } = await this.db.admin.query<ClientRow & { kind: TokenKind; resource: string | null; app_id: string | null; expires_at: Date | null }>(
      `select c.*, t.kind, t.resource, t.app_id, t.expires_at from tokens t join clients c on c.id = t.client_id
        where t.hash = $1 and t.kind <> 'refresh' and (t.expires_at is null or t.expires_at > now()) and c.revoked_at is null`,
      [hashToken(token)]);
    const r = rows[0];
    if (!r) return null;
    if (!r.last_seen_at || Date.now() - r.last_seen_at.getTime() > LAST_SEEN_EVERY_MS) {
      await this.db.admin.query('update clients set last_seen_at = now() where id = $1', [r.id]);
    }
    return { ...toPrincipal(r), kind: r.kind, resource: r.resource, appId: r.app_id, expiresAt: r.expires_at };
  }

  /** Sign the user in as themselves, for the dashboard or the CLI. */
  async ownerSession(userId: string, name: string): Promise<{ token: string; expiresAt: Date }> {
    const token = newToken('session');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
    await this.db.adminTx(async (sql) => {
      const id = await ownerClient(sql, userId, name);
      await sql.query(`insert into tokens (hash, client_id, kind, expires_at) values ($1, $2, 'session', $3)`, [hashToken(token), id, expiresAt]);
      await sql.query('delete from tokens where expires_at < now()');
    });
    return { token, expiresAt };
  }

  async endSession(token: string): Promise<void> {
    await this.db.admin.query(`delete from tokens where hash = $1 and kind = 'session'`, [hashToken(token)]);
  }

  // -- connections

  async listClients(userId: string): Promise<Client[]> {
    return (await this.db.admin.query<ClientRow>(`select * from clients where user_id = $1 and role = 'agent' order by created_at`, [userId])).rows.map(toClient);
  }

  async addClient(userId: string, input: ClientInput): Promise<{ client: Client; token: string }> {
    const c = ClientInput.parse(input);
    const token = newToken('agent');
    return this.db.adminTx(async (sql) => {
      const id = await insertClient(sql, userId, { ...c, role: 'agent', readSpaces: c.readSpaces ?? [c.writeSpace] });
      await sql.query(`insert into tokens (hash, client_id, kind) values ($1, $2, 'static')`, [hashToken(token), id]);
      return { client: toClient((await sql.query<ClientRow>('select * from clients where id = $1', [id])).rows[0]!), token };
    });
  }

  async updateClient(userId: string, id: string, input: ClientChange): Promise<Client> {
    const change = ClientChange.parse(input);
    const { rows } = await this.db.admin.query<ClientRow>(
      `update clients set name = coalesce($3, name), write_space = coalesce($4, write_space), read_spaces = coalesce($5::text[], read_spaces),
         muted_at = case when $6::boolean is null then muted_at when $6 then coalesce(muted_at, now()) else null end
       where user_id = $1 and id::text = $2 and role = 'agent' returning *`,
      [userId, id, change.name ?? null, change.writeSpace ?? null, change.readSpaces ?? null, change.muted ?? null]);
    if (!rows[0]) throw new MemoryError('not_found', 'No such connection.');
    return toClient(rows[0]);
  }

  /** For good. What it wrote stays. */
  async revokeClient(userId: string, id: string): Promise<Client> {
    return this.db.adminTx(async (sql) => {
      const { rows } = await sql.query<ClientRow>(
        `update clients set revoked_at = coalesce(revoked_at, now()) where user_id = $1 and id::text = $2 and role = 'agent' returning *`, [userId, id]);
      if (!rows[0]) throw new MemoryError('not_found', 'No such connection.');
      await sql.query('delete from tokens where client_id = $1', [rows[0].id]);
      return toClient(rows[0]);
    });
  }

  async spaces(userId: string): Promise<string[]> {
    const { rows } = await this.db.admin.query<{ s: string }>(
      `select distinct s from (select write_space as s from clients where user_id = $1 union select unnest(read_spaces) from clients where user_id = $1) x order by 1`, [userId]);
    return [...new Set([DEFAULT_SPACE, ...rows.map((r) => r.s)])];
  }

  // -- OAuth storage (the protocol itself is in server/oauth)

  async saveApp(app: { clientId: string }): Promise<void> {
    await this.db.admin.query('insert into oauth_apps (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data', [app.clientId, JSON.stringify(app)]);
  }

  /** Anyone may register an app, so those that never led to a sign-in go after a day. */
  async prune(): Promise<void> {
    await this.db.admin.query(`delete from oauth_apps a where created_at < now() - interval '1 day' and not exists (select 1 from tokens t where t.app_id = a.id)`);
    await this.db.admin.query('delete from oauth_grants where expires_at < now()');
    await this.db.admin.query('delete from tokens where expires_at < now()');
  }

  async getApp<T>(clientId: string): Promise<T | null> {
    return (await this.db.admin.query<{ data: T }>('select data from oauth_apps where id = $1', [clientId])).rows[0]?.data ?? null;
  }

  async putGrant(hash: string, data: unknown, expiresAt: Date): Promise<void> {
    await this.db.admin.query('delete from oauth_grants where expires_at < now()');
    await this.db.admin.query('insert into oauth_grants (hash, data, expires_at) values ($1, $2, $3)', [hash, JSON.stringify(data), expiresAt]);
  }

  async takeGrant(hash: string): Promise<unknown | null> {
    return (await this.db.admin.query<{ data: unknown }>('delete from oauth_grants where hash = $1 and expires_at > now() returning data', [hash])).rows[0]?.data ?? null;
  }

  async createConnection(c: { userId: string; name: string; platform: string; writeSpace: string; readSpaces: string[] }): Promise<{ clientId: string }> {
    return { clientId: await this.db.adminTx((sql) => insertClient(sql, c.userId, { ...c, role: 'agent', channel: 'mcp' })) };
  }

  async issueTokens(c: { connectionId: string; appId: string; resource: string }): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    return this.db.adminTx((sql) => issue(sql, c));
  }

  /** End every token of a connection. The connection and what it wrote stay. */
  async revokeConnection(connectionId: string): Promise<void> {
    await this.db.admin.query('delete from tokens where client_id::text = $1', [connectionId]);
  }

  async rotate(refreshToken: string, appId: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number } | null> {
    return this.db.adminTx(async (sql) => {
      const { rows } = await sql.query<{ client_id: string; resource: string; used_at: Date | null; revoked_at: Date | null }>(
        `select t.client_id, t.resource, t.used_at, c.revoked_at from tokens t join clients c on c.id = t.client_id
          where t.hash = $1 and t.kind = 'refresh' and t.app_id = $2 and t.expires_at > now() for update of t`, [hashToken(refreshToken), appId]);
      const t = rows[0];
      if (!t || t.revoked_at) return null;
      if (t.used_at) { // Someone holds a copy. End every token of this connection; the user signs in again.
        await sql.query('delete from tokens where client_id = $1', [t.client_id]);
        return null;
      }
      await sql.query('update tokens set used_at = now() where hash = $1', [hashToken(refreshToken)]);
      return issue(sql, { connectionId: t.client_id, appId, resource: t.resource });
    });
  }

  async revoke(token: string, appId: string): Promise<void> {
    await this.db.admin.query(
      `delete from tokens where app_id = $2 and client_id = (select client_id from tokens where hash = $1 and app_id = $2)`, [hashToken(token), appId]);
  }
}

async function defaultTenant(sql: Sql): Promise<string> {
  await sql.query('select pg_advisory_xact_lock(727275)');
  const { rows } = await sql.query<{ id: string }>('select id from tenants order by created_at limit 1');
  if (rows[0]) return rows[0].id;
  const id = randomUUID();
  await sql.query(`insert into tenants (id, name) values ($1, 'default')`, [id]);
  return id;
}

/** The user acting in person, once per place they do it from, so the audit trail can tell. */
async function ownerClient(sql: Sql, userId: string, name: string): Promise<string> {
  const { rows } = await sql.query<{ id: string }>(`select id from clients where user_id = $1 and role = 'owner' and name = $2 limit 1`, [userId, name]);
  return rows[0]?.id ?? insertClient(sql, userId, { name, platform: 'agent-memory', role: 'owner', channel: 'owner', writeSpace: DEFAULT_SPACE, readSpaces: [DEFAULT_SPACE] });
}

async function insertClient(sql: Sql, userId: string, c: { name: string; platform: string; role: string; channel: string; writeSpace: string; readSpaces: string[] }): Promise<string> {
  const id = randomUUID();
  await sql.query(
    `insert into clients (id, user_id, name, platform, role, channel, write_space, read_spaces) values ($1, $2, $3, $4, $5, $6, $7, $8::text[])`,
    [id, userId, c.name, c.platform, c.role, c.channel, SpaceName.parse(c.writeSpace), c.readSpaces.map((s) => SpaceName.parse(s))]);
  return id;
}

async function issue(sql: Sql, c: { connectionId: string; appId: string; resource: string }) {
  const accessToken = newToken('agent');
  const refreshToken = newToken('refresh');
  await sql.query(
    `insert into tokens (hash, client_id, kind, app_id, resource, expires_at) values
       ($1, $3, 'access', $4, $5, now() + make_interval(secs => $6)), ($2, $3, 'refresh', $4, $5, now() + make_interval(days => $7))`,
    [hashToken(accessToken), hashToken(refreshToken), c.connectionId, c.appId, c.resource, ACCESS_SECONDS, REFRESH_DAYS]);
  return { accessToken, refreshToken, expiresIn: ACCESS_SECONDS };
}
