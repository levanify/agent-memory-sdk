/** Who sent a request, and which memory it reaches. Everything about people comes from Agent Access. */
import { type Identity, type People, traceOf } from '@agent-access/client';
import type { Caller, Principal } from '../core/connections.js';
import type { Service } from '../core/service.js';
import { mayOpen, type Whose } from '../core/whose.js';
import { MemoryError, type Scope } from '../types.js';
import { type Do, doing } from './doing.js';

/** What an agent can be allowed to do here. */
export const SCOPES = ['read', 'write'] as const satisfies Scope[];
/** In which an agent says what it is, the first time it comes. */
export const PLATFORM_HEADER = 'agent-memory-platform';

const NAMES: [RegExp, string][] = [
  [/claude[\s-]?code/i, 'claude-code'], [/claude/i, 'claude'], [/codex/i, 'codex'], [/chatgpt|openai/i, 'chatgpt'],
  [/grok[\s-]?bot/i, 'grok-bot'], [/grok/i, 'grok'], [/gemini[\s-]?cli/i, 'gemini-cli'], [/gemini/i, 'gemini'], [/manus/i, 'manus'], [/cursor/i, 'cursor'], [/copilot/i, 'copilot'],
];
const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').slice(0, 40).replace(/^-|-$/g, '') || 'app';
const platformOf = (name: string): string => NAMES.find(([re]) => re.test(name))?.[1] ?? plain(name);

const bearer = (request: Request): string | undefined => request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];

/** `act` is the way to the memory. It reports what an agent does, and nothing about the person. */
export interface Found { who: Principal; identity: Identity; whose: Whose; act: Do }

export function callers(people: People, service: Service) {
  const { connections } = service;
  /** The same answer whether there is no such memory or it is not theirs. */
  async function allowed(identity: Identity, whose: Whose): Promise<Whose> {
    if (!await mayOpen(people, identity, whose)) throw new MemoryError('not_found', 'You have no memory there.');
    return whose;
  }
  /**
   * A key is made by the user for an agent of theirs, and its hooks report what the user typed. An app that
   * signed in by itself has only the word of its model, so it cannot report whole turns as the user's.
   */
  const channel = (token: string): Caller['channel'] => (people.kind !== 'access' || token.startsWith('aak_') ? 'hook' : 'mcp');

  return {
    /** The person in the browser, or null. `organization` is the memory they chose; without it, their own. */
    async person(request: Request, organization?: string): Promise<Found | null> {
      const identity = await people.who(request);
      if (!identity) return null;
      // Whoever is alone here has one memory, the one their agents work in.
      const only = people.kind === 'me' ? identity.organizations[0]!.id : null;
      const whose = await allowed(identity, { person: identity.person.id, organization: organization || only });
      const who = await connections.forPerson(whose);
      return { who, identity, whose, act: doing(service.memory(who), () => {}) };
    },

    /** The agent that sent this, in the one memory it was allowed, or the answer that makes it sign in. */
    async agent(request: Request): Promise<Found | Response> {
      const identity = await people.agent(request);
      if (identity instanceof Response) return identity;
      if (bearer(request)?.startsWith('kit_') && !identity.kit?.personal) throw new MemoryError('forbidden', 'Allow Memory separately before using it with Agent Kit.');
      const { agent, organization, scopes } = identity;
      const said = request.headers.get(PLATFORM_HEADER);
      const platform = said ? plain(said) : platformOf(agent.name);
      const whose = await allowed(identity, { person: identity.person.id, organization });
      const who = await connections.forAgent(whose, {
        // All agents of somebody who is alone share one key, so what they call themselves tells them apart.
        ...(people.kind === 'me' ? { id: `${agent.id}/${platform}`, name: platform } : { id: agent.id, name: agent.name }),
        platform, channel: channel(bearer(request)!), delegated: identity.kit?.personal === true, scopes: SCOPES.filter((s) => scopes.includes(s)),
      });
      const trace = traceOf(request);
      return { who, identity, whose, act: doing(service.memory(who), (done) => { people.record(identity, { ...done, trace }); }) };
    },
  };
}
