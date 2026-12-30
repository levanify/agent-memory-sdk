/**
 * What the user no longer wants here. Every way in asks here first: a hook, an import, an export put back, and the
 * model that reads old turns. What was erased leaves a mark, which holds no words of it: a key, a hash and a date.
 *
 * One rule holds for all marks: nothing that is here has one. So a mark is not left while a copy stays, and goes when
 * somebody says the same again. Otherwise an export would arrive elsewhere without what it holds.
 */
import type { Sql } from './db.js';
import { factHash, hashText } from './text.js';

/** Two routes reporting the same turn do so within this window. */
const SAME_TURN = '10 minutes';
/** The same words ($3) at about the same time ($4). */
export const SAME_WORDS = `text_hash = $3 and at between $4::timestamptz - interval '${SAME_TURN}' and $4::timestamptz + interval '${SAME_TURN}'`;

/** The user erased this fact, or it was forgotten or replaced and then went with its turn. With a date, only what was said until then. */
const erasedFact = (hash: string) => `fact:${hash}`;
/** It went with a turn it was drawn from. The model may draw it again from a turn that is still here. */
const drawnFact = (hash: string) => `drawn:${hash}`;
/** How a turn is remembered by its id, for facts that name it so. */
export const turnMark = (id: string): string => `event:${id}`;
/** The conversation up to a date. No turn has such a key, because its session cannot be empty. */
const sessionMark = (platform: string, session: string) => `session::${platform}:${session}`;

export interface TurnId { platform: string; session: string; key: string; user: string; assistant: string; at: Date }

export const turnIsGone = async (sql: Sql, userId: string, t: TurnId): Promise<boolean> =>
  (await sql.query(`select 1 from tombstones where user_id = $1 and (source_key = $2 or (${SAME_WORDS}) or (source_key = $5 and at >= $4)) limit 1`,
    [userId, t.key, hashText(t.user, t.assistant), t.at, sessionMark(t.platform, t.session)])).count > 0;

/** Whether an import should leave a fact out: it was erased, or this space has it forgotten, waiting for the user, or replaced since. */
export const factIsGone = async (sql: Sql, userId: string, { space, text, since }: { space: string; text: string; since: Date | null }): Promise<boolean> => {
  const hash = factHash(text);
  return await marked(sql, userId, hash, since, [drawnFact(hash)]) || (await sql.query(
    `select 1 from facts where user_id = $1 and space = $2 and text_hash = $3 and (status in ('archived', 'disputed') or (status = 'superseded' and ($4::timestamptz is null or until >= $4))) limit 1`,
    [userId, space, hash, since])).count > 0;
};
/** The same for a fact that the model drew from turns that are here, the last of them from `said`. */
export const drawnIsGone = async (sql: Sql, userId: string, { space, text, said }: { space: string; text: string; said: Date }): Promise<boolean> => {
  const hash = factHash(text);
  return await marked(sql, userId, hash, said) || (await sql.query(
    `select 1 from facts where user_id = $1 and space = $2 and text_hash = $3 and (status = 'archived' or (status = 'superseded' and until >= $4::timestamptz)) limit 1`, [userId, space, hash, said])).count > 0;
};
/** For a line of our own export, which brings its history with it: only what was erased. */
export const savedFactIsGone = (sql: Sql, userId: string, f: { text: string; since: Date; sources: string[]; turns: string[] }): Promise<boolean> => {
  const hash = factHash(f.text);
  return marked(sql, userId, hash, f.since, [drawnFact(hash), ...f.sources.map(turnMark), ...f.turns]);
};
const marked = async (sql: Sql, userId: string, hash: string, since: Date | null, keys: string[] = []): Promise<boolean> =>
  (await sql.query('select 1 from tombstones where user_id = $1 and (source_key = any($2::text[]) or (source_key = $3 and (at is null or $4::timestamptz is null or at >= $4))) limit 1',
    [userId, keys, erasedFact(hash), since])).count > 0;

/** Somebody said it again. */
export const isBack = (sql: Sql, userId: string, hash: string): Promise<unknown> =>
  sql.query('delete from tombstones where user_id = $1 and source_key = any($2::text[])', [userId, [erasedFact(hash), drawnFact(hash)]]);

/** Call these once the records are deleted. `asked`: the user meant the fact itself, not a turn it was drawn from. */
export async function markFacts(sql: Sql, userId: string, facts: { text_hash: string; status: string; until: Date | null }[], asked: boolean): Promise<void> {
  const marks = new Map<string, Date | null>();
  for (const { text_hash: hash, status, until } of facts) {
    if (!asked) marks.set(drawnFact(hash), null);
    // What the user had done with it outlives it, or another turn would bring it back.
    if (asked || status === 'archived') marks.set(erasedFact(hash), null);
    else if (status === 'superseded' && until) {
      const other = marks.get(erasedFact(hash));
      if (other === undefined || (other && other < until)) marks.set(erasedFact(hash), until);
    }
  }
  await mark(sql, userId, [...marks].map(([key, at]) => ({ key, hash: null, at })));
}
export const markSession = (sql: Sql, userId: string, platform: string, session: string, until: Date): Promise<void> =>
  mark(sql, userId, [{ key: sessionMark(platform, session), hash: null, at: until }]);

/** Leaves marks, except of what is here. */
export async function mark(sql: Sql, userId: string, marks: { key: string; hash: string | null; at: Date | null }[]): Promise<void> {
  if (!marks.length) return;
  const event = (condition: string) => `exists (select 1 from events e where e.user_id = $1 and ${condition})`;
  await sql.query(
    // The same words can stay in another space. Then only the turn itself is marked.
    `insert into tombstones (user_id, source_key, text_hash, at)
     select $1, m.key, case when ${event(`e.text_hash = m.hash and e.at between m.at - interval '${SAME_TURN}' and m.at + interval '${SAME_TURN}'`)} then null else m.hash end, m.at
       from unnest($2::text[], $3::text[], $4::timestamptz[]) m(key, hash, at)
      where not (m.key ~ '^(fact|drawn):' and exists (select 1 from facts f where f.user_id = $1 and f.text_hash = split_part(m.key, ':', 2)))
        and not ${event('e.source_key = m.key')} and not (m.key like 'event:%' and ${event('e.id = substr(m.key, 7)')})
        and not (m.key like 'session::%' and ${event("e.at <= m.at and 'session::' || e.platform || ':' || e.session = m.key")})
     on conflict (user_id, source_key) do update set at = case when tombstones.at is null or excluded.at is null then null else greatest(tombstones.at, excluded.at) end
       where tombstones.source_key ~ '^(fact|session:):'`,
    [userId, marks.map((m) => m.key), marks.map((m) => m.hash), marks.map((m) => m.at)]);
}
