/**
 * The records themselves: how one is named and recognised, and the only code that adds or closes a fact.
 * Used by the engine (what is said outright), by distilling and by restoring an export. Who may do it is
 * decided there.
 */
import { createHash, randomBytes } from 'node:crypto';
import { MAX_FACT_CHARS, MemoryError, type FactKind, type FactStatus } from '../types.js';
import { wordPrefix } from './access.js';
import type { Sql } from './db.js';
import { clean, oneLine, toVector } from './text.js';

/** Two routes reporting the same turn do so within this window. */
const SAME_TURN = '10 minutes';
const ID_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

export const newId = (type: 'e' | 'f'): string => `${type}_${[...randomBytes(12)].map((b) => ID_ALPHABET[b & 31]).join('')}`;
export const hashText = (...parts: string[]): string => createHash('sha256').update(parts.map((p) => p.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).join('\u0000')).digest('hex').slice(0, 32);

/** How an erased fact is remembered as erased. */
export const factKey = (text: string): string => `fact:${hashText(text)}`;

/** Checking what is there and adding to it must not interleave, so each user has one writer at a time. Call it first. */
export const oneWriter = (sql: Sql, userId: string): Promise<unknown> => sql.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [userId]);

export const factVector = (userId: string, text: string, project: string | null) => toVector(wordPrefix(userId), `${text} ${project ?? ''}`);

/** How a turn that was erased is remembered by its id. */
export const turnKey = (id: string): string => `event:${id}`;
/** The same words ($3) at about the same time ($4). */
export const SAME_WORDS = `text_hash = $3 and at between $4::timestamptz - interval '${SAME_TURN}' and $4::timestamptz + interval '${SAME_TURN}'`;
export const turnWasErased = async (sql: Sql, userId: string, sourceKey: string, textHash: string, at: Date): Promise<boolean> =>
  (await sql.query(`select 1 from tombstones where user_id = $1 and (source_key = $2 or (${SAME_WORDS})) limit 1`, [userId, sourceKey, textHash, at])).count > 0;

export const wasErased = async (sql: Sql, userId: string, text: string): Promise<boolean> =>
  (await sql.query('select 1 from tombstones where user_id = $1 and source_key = $2', [userId, factKey(text)])).count > 0;

export interface NewFact {
  userId: string; clientId: string | null; platform: string; space: string; project: string | null; text: string; kind: FactKind; trust: number; since: Date;
  requireActive?: boolean; replaces: string[]; sources: string[]; distilledBy: string | null;
}

/**
 * The only way a fact comes to exist. A change never edits: the new fact is added and the old one is
 * closed with a date. A less trusted fact cannot close a more trusted one; it is kept aside as
 * disputed for the user to settle, so one compromised agent cannot rewrite what the others know.
 */
export async function insertFact(sql: Sql, f: NewFact): Promise<string> {
  const text = oneLine(clean(f.text, MAX_FACT_CHARS));
  if (!text) throw new MemoryError('invalid', 'A fact needs some text.');
  const old = f.replaces.length
    ? (await sql.query<{ id: string; trust: number }>(`select id, trust from facts where user_id = $1 and space = $2 and status = 'active' and id = any($3::text[]) for update`, [f.userId, f.space, f.replaces])).rows
    : [];
  const stronger = old.filter((o) => o.trust > f.trust).sort((a, b) => b.trust - a.trust)[0];
  const status: FactStatus = stronger ? 'disputed' : 'active';
  const hash = hashText(text);
  const same = (await sql.query<{ id: string; trust: number; distilled_by: string | null }>(
    `select id, trust, distilled_by from facts where user_id = $1 and space = $2 and coalesce(project, '') = coalesce($3, '') and text_hash = $4 and status = $5 limit 1`, [f.userId, f.space, f.project, hash, status])).rows[0];
  if (f.requireActive && old.length !== new Set(f.replaces).size) {
    if (same) return same.id;
    throw new MemoryError('invalid', 'A fact changed or is unavailable. Recall it again before replacing it.');
  }
  let id = same?.id;
  // Something said outright stands on its own. That a conversation also mentions it does not tie it to that conversation.
  const sources = same && f.distilledBy && !same.distilled_by ? [] : [...f.sources];
  if (id) {
    await saidAgain(sql, f.userId, [id], f.since);
    if (f.trust > same!.trust) {
      await sql.query('update facts set trust = $3, client_id = $4, platform = $5, distilled_by = $6 where user_id = $1 and id = $2', [f.userId, id, f.trust, f.clientId, f.platform, f.distilledBy]);
      if (!f.distilledBy) await sql.query('delete from fact_sources where user_id = $1 and fact_id = $2', [f.userId, id]);
    }
  } else {
    id = newId('f');
    const { vector, length } = factVector(f.userId, text, f.project);
    await sql.query(
      `insert into facts (user_id, id, text, kind, status, space, project, trust, client_id, platform, distilled_by, since, disputes, text_hash, terms, length, reviewed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::tsvector, $16, case when $11::text is null then null else now() end)`,
      [f.userId, id, text, f.kind, status, f.space, f.project, f.trust, f.clientId, f.platform, f.distilledBy, f.since, stronger?.id ?? null, hash, vector, length]);
  }
  // A distilled change may repeat what it replaced ("moved from X to Y"), so it also rests on where X came from.
  if (f.distilledBy && !stronger && !same) {
    sources.push(...(await sql.query<{ event_id: string }>('select event_id from fact_sources where user_id = $1 and fact_id = any($2::text[])', [f.userId, old.map((o) => o.id)])).rows.map((r) => r.event_id));
  }
  for (const eventId of new Set(sources)) {
    await sql.query('insert into fact_sources (user_id, fact_id, event_id) values ($1, $2, $3) on conflict do nothing', [f.userId, id, eventId]);
  }
  if (!stronger) await closeFacts(sql, f.userId, old.map((o) => o.id).filter((o) => o !== id), id, f.since);
  return id;
}

/** The user said these again, which keeps them from fading behind newer ones. */
export const saidAgain = (sql: Sql, userId: string, ids: string[], at: Date): Promise<unknown> =>
  sql.query(`update facts set said_at = greatest(said_at, since, $3::timestamptz) where user_id = $1 and id = any($2::text[]) and status = 'active'`, [userId, ids, at]);

/** Close facts in favour of one that is still believed. Whoever disputed a closed fact now disputes its successor. */
export async function closeFacts(sql: Sql, userId: string, ids: string[], by: string, at: Date): Promise<void> {
  if (!ids.length) return;
  const { rows } = await sql.query<{ id: string }>(
    `update facts set status = 'superseded', until = greatest(since, $4::timestamptz), replaced_by = $3 where user_id = $1 and id = any($2::text[]) and status = 'active'
       and exists (select 1 from facts b where b.user_id = $1 and b.id = $3 and b.status = 'active') returning id`, [userId, ids, by, at]);
  await sql.query(`update facts set disputes = $3 where user_id = $1 and disputes = any($2::text[]) and id <> $3`, [userId, rows.map((r) => r.id), by]);
}
