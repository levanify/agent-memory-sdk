/**
 * What the user no longer wants here. Every way in asks here first: a hook, an import, an export put back, and the
 * model that reads old turns. What was erased leaves a mark, which holds no words of it: a key, a hash and a date.
 *
 * One rule holds for all marks: nothing that is here has one. So a mark is not left while a copy stays, and goes when
 * somebody says the same again. Otherwise an export would arrive elsewhere without what it holds.
 */
import { Effect, Option } from 'effect';
import { asJson, query } from './db.js';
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

/** Whether there is any such row. */
const some = (text: string, values: Parameters<typeof query>[1]) => Effect.map(query(text, values), ({ count }) => count > 0);

export const turnIsGone = (userId: string, t: TurnId) =>
  some(`select 1 from tombstones where user_id = $1 and (source_key = $2 or (${SAME_WORDS}) or (source_key = $5 and at >= $4)) limit 1`,
    [userId, t.key, hashText(t.user, t.assistant), t.at, sessionMark(t.platform, t.session)]);

/** Where a fact would stand. The same words in another space or project are another fact. */
interface Place { space: string; project: string | null; text: string }

/** Whether an import should leave a fact out: it was erased, or is forgotten here, waits for the user, or was replaced since. */
export const factIsGone = (userId: string, f: Place & { since: Date | null }) => either(
  marked(userId, f.text, f.since, [drawnFact(factHash(f.text))]),
  closed(userId, f, `status in ('archived', 'disputed') or (status = 'superseded' and ($5::timestamptz is null or until >= $5))`, f.since));
/** The same for a fact that the model drew from turns that are here, the last of them from `said`. Which project it is about is only the model's guess. */
export const drawnIsGone = (userId: string, f: Place & { said: Date }) => either(
  marked(userId, f.text, f.said), closed(userId, f, `status = 'superseded' and until >= $5`, f.said),
  some(`select 1 from facts where user_id = $1 and space = $2 and text_hash = $3 and status = 'archived' limit 1`, [userId, f.space, factHash(f.text)]));
/** For a line of our own export, which brings its history with it: what was erased, and what was closed here after that line was written. */
export const savedFactIsGone = (userId: string, f: Place & { status: string; since: Date; createdAt: Date; sources: readonly string[]; turns: readonly string[] }) => either(
  marked(userId, f.text, f.since, [drawnFact(factHash(f.text)), ...f.sources.map(turnMark), ...f.turns]),
  ...(f.status === 'active' ? [closed(userId, f, `status in ('archived', 'superseded') and until > $5`, f.createdAt)] : []));

/** `condition` is about the same fact here, and about `date` as $5. */
const closed = (userId: string, f: Place, condition: string, date: Date | null) =>
  some(`select 1 from facts where user_id = $1 and space = $2 and coalesce(project, '') = coalesce($3, '') and text_hash = $4 and (${condition}) limit 1`,
    [userId, f.space, f.project, factHash(f.text), date]);
const marked = (userId: string, text: string, since: Date | null, keys: string[] = []) =>
  some('select 1 from tombstones where user_id = $1 and (source_key = any($2::text[]) or (source_key = $3 and (at is null or $4::timestamptz is null or at >= $4))) limit 1',
    [userId, keys, erasedFact(factHash(text)), since]);
/** The first that says yes ends it. */
const either = <E, R>(...asked: Effect.Effect<boolean, E, R>[]) => Effect.map(Effect.findFirst(asked, (one) => one), Option.isSome);

/** Somebody said it again. */
export const isBack = (userId: string, hash: string) =>
  query('delete from tombstones where user_id = $1 and source_key = any($2::text[])', [userId, [erasedFact(hash), drawnFact(hash)]]);

/** Call these once the records are deleted. `asked`: the user meant the fact itself, not a turn it was drawn from. */
export const markFacts = Effect.fnUntraced(function* (userId: string, facts: { text_hash: string; status: string; until: Date | null }[], asked: boolean) {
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
  yield* mark(userId, [...marks].map(([key, at]) => ({ key, hash: null, at })));
});
export const markSession = (userId: string, platform: string, session: string, until: Date) =>
  mark(userId, [{ key: sessionMark(platform, session), hash: null, at: until }]);

/** Leaves marks, except of what is here. */
export const mark = Effect.fnUntraced(function* (userId: string, marks: { key: string; hash: string | null; at: Date | null }[]) {
  if (!marks.length) return;
  const event = (condition: string) => `exists (select 1 from events e where e.user_id = $1 and ${condition})`;
  yield* query(
    // The same words can stay in another space. Then only the turn itself is marked.
    `insert into tombstones (user_id, source_key, text_hash, at)
     select $1, m.key, case when ${event(`e.text_hash = m.hash and e.at between m.at - interval '${SAME_TURN}' and m.at + interval '${SAME_TURN}'`)} then null else m.hash end, m.at
       from jsonb_to_recordset($2::jsonb) m(key text, hash text, at timestamptz)
      where not (m.key ~ '^(fact|drawn):' and exists (select 1 from facts f where f.user_id = $1 and f.text_hash = split_part(m.key, ':', 2)))
        and not ${event('e.source_key = m.key')} and not (m.key like 'event:%' and ${event('e.id = substr(m.key, 7)')})
        and not (m.key like 'session::%' and ${event("e.at <= m.at and 'session::' || e.platform || ':' || e.session = m.key")})
     on conflict (user_id, source_key) do update set at = case when tombstones.at is null or excluded.at is null then null else greatest(tombstones.at, excluded.at) end
       where tombstones.source_key ~ '^(fact|session:):'`,
    [userId, asJson(marks)]);
});
