/**
 * Whose memory something is, and the one rule for who gets to it. People, organizations and agents are
 * known to Agent Access; here is only what follows from them.
 */
import type { Identity } from '@agent-access/client';
import type { People } from '@agent-access/client/effect';
import { Effect } from 'effect';

/** Somebody has one memory of their own and one for each organization. Nothing in one is ever seen from another. */
export interface Whose {
  person: string;
  /** Null for what is only the person's. */
  organization: string | null;
}

/** What is asked of Agent Access while no request is there to answer. */
export type Directory = Pick<People['Service'], 'identity' | 'roleOf' | 'credits'>;

/** `identity` is whoever asks, person or agent, with everything they belong to at this moment. */
export function mayOpen(people: Pick<Directory, 'roleOf'>, identity: Identity | null, { person, organization }: Whose) {
  const principal = organization === null ? `person:${person}` as const : `member:${organization}:${person}` as const;
  return Effect.map(people.roleOf({ organization, shares: [{ principal, role: 'owner' }] }, identity), (role) => role !== null);
}
