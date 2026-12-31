/** The HTTP face: who is calling, what they sent, and which engine call answers it. No rules live here. */
import { People, type Respond } from '@agent-access/client/effect';
import { type Ask, httpApp, type No, respond, route, type Route, streamed, usualRefusals, within } from '@agent-kit/product/effect';
import type { Database } from '@agent-kit/database/effect';
import { dropping } from '@agent-kit/product/effect/schema';
import { Cause, Context, Effect, Fiber, Result, Schema, Stream } from 'effect';
import * as connections from '../core/connections.js';
import { admin } from '../core/db.js';
import type { Memory } from '../core/engine.js';
import { forPerson, logFailure, SORRY } from '../core/problem.js';
import { Memories } from '../core/service.js';
import { Conflict, Forbidden, Invalid, NotFound } from '../errors.js';
import { read } from '../input.js';
import { type Connecting, type Me, BriefQuery, ClientChange, EventInput, FactChange, FactInput, FactsQuery, ImportInput, Page, RecallQuery, SessionsQuery } from '../types.js';
import { VERSION } from '../version.js';
import { enterAgent, enterPerson, Here, SIGN_IN } from './callers.js';
import { type Action, UNTOLD } from './doing.js';
import { linesOfUsers } from './lanes.js';
import { answerAgent } from './mcp.js';
import { answerFile, loadWeb } from './web.js';

export interface AppOptions {
  /** Public address without a trailing slash, for example https://memory.example.com. */
  readonly origin: string;
  readonly webDir: string;
}

const MB = 1024 * 1024;
const EVERY = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;

const Name = Schema.String.check(Schema.isMinCodePoints(1));
const SessionRef = dropping({ ...Page, platform: Name, session: Name });
const Turns = dropping({ events: Schema.Array(EventInput).check(Schema.isMinLength(1), Schema.isMaxLength(100)) });
type Readable = Schema.ConstraintDecoder<unknown>;

const asked = <S extends Readable>(ask: Ask, schema: S) => Effect.fromResult(read(schema)(ask.query));
const parse = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
const sent = <S extends Readable>(ask: Ask, schema: S) => Effect.flatMap(ask.text, (text) =>
  Effect.fromResult(Result.flatMap(Result.mapError(parse(text), () => new Invalid({ message: 'The body must be JSON.' })), read(schema))));

/** Whoever asked may give up waiting. What they asked for is done all the same: a hook that is in a hurry has still said what happened. */
const finished = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.flatMap(Effect.forkDetach(work), Fiber.join);

type InMemory<R> = (memory: Memory, ask: Ask) => Effect.Effect<unknown, No, R>;
/** A route that works in the memory of whoever asks, and says what is being done there. */
const to = <R = never>(method: Route['methods'][number], path: `/${string}`, action: Action | typeof UNTOLD, work: InMemory<R>) =>
  route(method, path, (ask) => Effect.flatMap(Here, ({ act }) => Effect.map(act(action, (memory) => work(memory, ask)), (answer) => (answer instanceof Response ? answer : Response.json(answer)))));

const owner = Effect.flatMap(Here, ({ who }) => (who.role === 'owner' ? Effect.succeed(who) : Effect.fail(new Forbidden({ message: 'Only the user can do this, from the dashboard or the command line.' }))));

const me = Effect.gen(function* () {
  const { who: { role, channel, scopes, clientId, platform }, identity, whose } = yield* Here;
  const { kind } = yield* People;
  return Response.json({
    name: identity.person.name, person: identity.person.id, role, channel, scopes: [...scopes], clientId, platform, organization: whose.organization,
    organizations: kind === 'me' ? null : identity.organizations.map(({ id, name }) => ({ id, name })),
  } satisfies Me);
});
const connecting = Effect.gen(function* () {
  yield* owner;
  const { identity } = yield* Here;
  const people = yield* People;
  const answer: Connecting = yield* people.connecting(identity);
  return Response.json(answer);
});

const consolidate = Effect.gen(function* () {
  const { userId } = yield* owner;
  const memories = yield* Memories;
  if (!memories.canDistil) return yield* new Invalid({ message: 'No model is set up. Set AGENT_MEMORY_LLM; until then memory keeps and finds every turn, but writes no facts of its own.' });
  const r = yield* memories.distil(userId).pipe(Effect.catchCause((cause) =>
    // Usually the model or its settings, and the user is the one who can fix those.
    Effect.andThen(logFailure(`distilling failed for user ${userId}`, cause), new Conflict({ message: forPerson(Cause.squash(cause)) }))));
  if (!r) return yield* new Conflict({ message: 'Already being distilled. Try again in a minute.' });
  return Response.json(r);
});

const encoder = new TextEncoder();
const exported = Effect.fnUntraced(function* (memory: Memory, ask: Ask) {
  yield* owner;
  const day = new Date().toISOString().slice(0, 10);
  const file = (type: string, ending: string) => ({ headers: { 'content-type': `${type}; charset=utf-8`, 'content-disposition': `attachment; filename="memory-${day}.${ending}"` } });
  if (ask.query.format === 'markdown') return new Response(yield* memory.exportMarkdown(), file('text/markdown', 'md'));
  const lines = yield* memory.exportLines;
  return yield* streamed(lines.pipe(
    Stream.map((line) => encoder.encode(line)),
    // The web server prints this one itself.
    Stream.catchCause((cause) => Stream.fromEffect(Effect.andThen(logFailure('GET /v1/export failed', cause), Effect.die(new Error(SORRY))))),
  ), file('application/x-ndjson', 'jsonl'));
});

const imported = Effect.fnUntraced(function* (memory: Memory, ask: Ask) {
  yield* owner;
  const { events, records, facts, platform, space } = yield* sent(ask, ImportInput);
  const from = { platform, space };
  const result = events.length ? yield* memory.ingest(events, from) : { stored: 0, duplicates: 0, erased: 0 };
  const back = records.length ? yield* memory.restore(records) : null;
  if (back) for (const k of ['stored', 'duplicates', 'erased'] as const) result[k] += back[k];
  let added = back?.facts ?? 0;
  for (const fact of facts) {
    const isAdded = yield* memory.remember(fact, from).pipe(Effect.as(true), Effect.catchTag('Conflict', () => Effect.succeed(false)));
    if (isAdded) added++; else result.erased++;
  }
  return { ...result, facts: added };
});

const API: readonly Route<Here | Memories | People | Database>[] = [
  route('GET', '/me', () => me),
  route('GET', '/connecting', () => connecting),
  to('POST', '/events', UNTOLD, (m, ask) => Effect.flatMap(sent(ask, Turns), ({ events }) => m.ingest(events))),
  to('GET', '/brief', 'recall', (m, ask) => Effect.flatMap(asked(ask, BriefQuery), (q) => m.brief(q))),
  to('POST', '/recall', 'recall', (m, ask) => Effect.flatMap(sent(ask, RecallQuery), m.recall)),
  to('GET', '/items/:id', 'recall', (m, ask) => m.open(idOf(ask))),

  to('GET', '/facts', 'recall', (m, ask) => Effect.flatMap(asked(ask, FactsQuery), m.facts)),
  to('POST', '/facts', 'remember', (m, ask) => sent(ask, FactInput).pipe(Effect.flatMap((f) => m.remember(f)), inside('fact'))),
  to('POST', '/facts/:id/archive', 'forget', (m, ask) => inside('fact')(m.archive(idOf(ask)))),
  to('PATCH', '/facts/:id', UNTOLD, (m, ask) => sent(ask, FactChange).pipe(Effect.flatMap((change) => m.revise(idOf(ask), change)), inside('fact'))),
  to('DELETE', '/facts/:id', UNTOLD, (m, ask) => m.eraseFact(idOf(ask), ask.query.sources === 'true')),

  to('GET', '/sessions', 'recall', (m, ask) => Effect.flatMap(asked(ask, SessionsQuery), m.sessions)),
  to('GET', '/sessions/events', 'recall', (m, ask) => asked(ask, SessionRef).pipe(Effect.flatMap((r) => m.session(r.platform, r.session, r)), inside('events'))),
  to('DELETE', '/sessions', UNTOLD, (m, ask) => Effect.flatMap(asked(ask, SessionRef), m.eraseEvents)),
  to('DELETE', '/events/:id', UNTOLD, (m, ask) => m.eraseEvents({ ids: [idOf(ask)] })),

  route('GET', '/clients', () => Effect.map(Effect.flatMap(owner, ({ userId }) => connections.list(userId)), (clients) => Response.json({ clients }))),
  route('PATCH', '/clients/:id', (ask) => Effect.gen(function* () {
    const { userId } = yield* owner;
    return Response.json({ client: yield* connections.update(userId, idOf(ask), yield* sent(ask, ClientChange)) });
  })),

  route('GET', '/stats', () => Effect.gen(function* () { return Response.json(yield* (yield* Memories).stats((yield* owner).userId)); })),
  route('POST', '/consolidate', () => consolidate),
  to('GET', '/export', UNTOLD, exported),
  to('POST', '/import', UNTOLD, imported),
  route(EVERY, '/*', () => Effect.fail(new NotFound({ message: 'No such address.' }))),
];

function idOf({ params }: Ask): string { return params.id ?? ''; }
function inside(name: string) { return <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.map(work, (value) => ({ [name]: value })); }

/** The same answer for a person and for an agent, which also learns where to sign in. */
const signInFirst = ({ response }: Respond) => {
  const how = response.headers.get('www-authenticate');
  return respond(Response.json({ error: { code: 'unauthorized', message: SIGN_IN } }, { status: 401, headers: how ? { 'www-authenticate': how } : {} }));
};

/** Everything that answers over HTTP. `Memories` and `People` have to be made for the same people. */
export const memoryApp = Effect.fn('Http.app')(function* ({ origin, webDir }: AppOptions) {
  const files = yield* loadWeb(webDir);
  const inTurn = linesOfUsers();

  /** Whoever sent it, or how to sign in. */
  const enter = Effect.fnUntraced(function* (ask: Ask) {
    const isAgent = ask.header('authorization') !== undefined;
    const here = isAgent ? yield* Effect.catchTag(enterAgent(ask.request), 'Respond', signInFirst) : yield* enterPerson(ask.request, ask.query.organization);
    const isReading = ask.request.method === 'GET' || ask.request.method === 'HEAD';
    if (!isAgent && !isReading && ask.header('origin') !== origin && ask.header('sec-fetch-site') !== 'same-origin') return yield* new Forbidden({ message: 'This request came from another site.' });
    return here;
  });
  const api = API.map((each) => ({ ...each, handler: (ask: Ask) => Effect.flatMap(Here, ({ who }) => inTurn(who.userId, each.handler(ask))) }));

  return httpApp({
    maxBytes: 8 * MB,
    open: [route('GET', '/healthz', () => Effect.as(admin.query('select 1'), Response.json({ ok: true, version: VERSION })))],
    // Signing in and out, and where agents learn how to. Everything else is for somebody.
    before: (ask) => Effect.flatMap(People, (people) => people.handle(ask.request)),
    routes: [
      ...within('/v1', (ask) => Effect.map(enter(ask), (here) => Context.make(Here, here)), api).map((each) => ({ ...each, handler: (ask: Ask) => finished(each.handler(ask)) })),
      // For agents and chat apps.
      route(EVERY, '/mcp', (ask) => finished(Effect.flatMap(enterAgent(ask.request), (here) => inTurn(here.who.userId, answerAgent(ask, here))))),
      route('GET', '/*', ({ url }) => Effect.succeed(answerFile(files, url.pathname))),
    ],
    refusals: {
      ...usualRefusals,
      tooLarge: { _tag: 'TooLarge', status: 413, code: 'invalid', message: 'Payload Too Large' },
      broken: { _tag: 'Broken', status: 500, code: 'internal', message: SORRY },
      json: ({ code, message }) => ({ error: { code, message } }),
    },
    missing: () => Effect.succeed(new Response('404 Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=UTF-8' } })),
    after: (response, { url, request }) => dressed(response, request.method === 'HEAD', url.pathname.startsWith('/v1/'), origin.startsWith('https://')),
  });
});

function dressed(response: Response, isHead: boolean, isPrivate: boolean, isSecure: boolean): Response {
  // Those of a redirect cannot be changed.
  const { status, statusText } = response;
  const made = new Response(isHead ? null : response.body, { status, statusText, headers: response.headers });
  made.headers.set('x-content-type-options', 'nosniff');
  if (isPrivate) made.headers.set('cache-control', 'no-store');
  // The pages for signing in have a policy of their own, which their form needs.
  if (!made.headers.has('referrer-policy')) made.headers.set('referrer-policy', 'no-referrer');
  if (isSecure) made.headers.set('strict-transport-security', 'max-age=31536000');
  return made;
}
