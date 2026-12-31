/** Who sent a request, and which memory it reaches. Everything about people comes from Agent Access. */
import { type Identity, People, traceOf } from '@agent-access/client/effect';
import { Context, Effect } from 'effect';
import { type Caller, forAgent, forPerson, type Principal } from '../core/connections.js';
import { Memories } from '../core/service.js';
import { mayOpen, type Whose } from '../core/whose.js';
import { Forbidden, NotFound, Unauthorized } from '../errors.js';
import type { Scope } from '../types.js';
import { type Do, type Done, doing } from './doing.js';

/** What an agent can be allowed to do here. */
export const SCOPES = ['read', 'write'] as const satisfies Scope[];
export const SIGN_IN = 'Sign in, or send the key of an agent.';
/** In which an agent says what it is, the first time it comes. */
export const PLATFORM_HEADER = 'agent-memory-platform';

const NAMES: [RegExp, string][] = [
  [/claude[\s-]?code/i, 'claude-code'], [/claude/i, 'claude'], [/codex/i, 'codex'], [/chatgpt|openai/i, 'chatgpt'],
  [/grok[\s-]?bot/i, 'grok-bot'], [/grok/i, 'grok'], [/gemini[\s-]?cli/i, 'gemini-cli'], [/gemini/i, 'gemini'], [/manus/i, 'manus'], [/cursor/i, 'cursor'], [/copilot/i, 'copilot'],
];
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'app';
const platformOf = (name: string): string => NAMES.find(([re]) => re.test(name))?.[1] ?? plain(name);

const bearer = (request: Request): string | undefined => request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];

/** Who sent this request. `act` is the way to the memory. It reports what an agent does, and nothing about the person. */
export class Here extends Context.Service<Here, {
  readonly who: Principal; readonly identity: Identity; readonly whose: Whose; readonly act: Do;
  /** For a door that says by itself what was done. */
  readonly tell: (done: Done) => Effect.Effect<void>;
}>()('agent-memory/Here') {}

/** The same answer whether there is no such memory or it is not theirs. */
const allowed = Effect.fnUntraced(function* (identity: Identity, whose: Whose) {
  if (!(yield* mayOpen(yield* People, identity, whose))) return yield* new NotFound({ message: 'You have no memory there.' });
  return whose;
});
const here = Effect.fnUntraced(function* (who: Principal, identity: Identity, whose: Whose, tell: (done: Done) => Effect.Effect<void>) {
  return Here.of({ who, identity, whose, tell, act: doing((yield* Memories).memory(who), tell) });
});

/** The person in the browser. `organization` is the memory they chose; without it, their own. */
export const enterPerson = Effect.fn('Callers.person')(function* (request: Request, organization?: string) {
  const people = yield* People;
  const identity = yield* people.who(request);
  if (!identity) return yield* new Unauthorized({ message: SIGN_IN });
  // Whoever is alone here has one memory, the one their agents work in.
  const only = people.kind === 'me' ? identity.organizations[0]?.id ?? null : null;
  const whose = yield* allowed(identity, { person: identity.person.id, organization: organization || only });
  return yield* here(yield* forPerson(whose), identity, whose, () => Effect.void);
});

/** The agent that sent this, in the one memory it was allowed. Fails with `Respond`, which has the answer that makes it sign in. */
export const enterAgent = Effect.fn('Callers.agent')(function* (request: Request) {
  const people = yield* People;
  const identity = yield* people.agent(request);
  const token = bearer(request) ?? '';
  if (token.startsWith('kit_') && !identity.kit?.personal) return yield* new Forbidden({ message: 'Allow Memory separately before using it with Agent Kit.' });
  const { agent, organization, scopes } = identity;
  const said = request.headers.get(PLATFORM_HEADER);
  const platform = said ? plain(said) : platformOf(agent.name);
  const whose = yield* allowed(identity, { person: identity.person.id, organization });
  // A key is made by the user for an agent of theirs, and its hooks report what the user typed. An app that
  // signed in by itself has only the word of its model, so it cannot report whole turns as the user's.
  const channel: Caller['channel'] = people.kind !== 'access' || token.startsWith('aak_') ? 'hook' : 'mcp';
  const who = yield* forAgent(whose, {
    // All agents of somebody who is alone share one key, so what they call themselves tells them apart.
    ...(people.kind === 'me' ? { id: `${agent.id}/${platform}`, name: platform } : { id: agent.id, name: agent.name }),
    platform, channel, delegated: identity.kit?.personal === true, scopes: SCOPES.filter((s) => scopes.includes(s)),
  });
  const trace = traceOf(request);
  return yield* here(who, identity, whose, ({ action, outcome, ms }) => people.record(identity, { action, outcome, ms, trace }));
});
