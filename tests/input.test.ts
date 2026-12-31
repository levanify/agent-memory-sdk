/** How input is read. Programs of others and files of years ago send it, so what is taken, and the words of a refusal, stay. */
import { Result } from 'effect';
import { describe, expect, it } from 'vitest';
import { SCHEMA } from '../src/core/distill.js';
import { read } from '../src/input.js';
import { EventInput, FactChange, FactInput, FactsQuery, RecallQuery, SavedRecord } from '../src/types.js';

const DAY = 'Invalid input: expected date, received Date';
const said = (r: Result.Result<unknown, Error>) => (Result.isSuccess(r) ? r.success : r.failure.message);

describe('a saved fact', () => {
  const fact = { type: 'fact', id: 'f_abcdef1', text: ' Likes\n tea ', kind: 'note', status: 'active', space: ' Work', project: null, trust: 'user', platform: 'codex', since: '2026-01-01', until: null, replacedBy: null, disputes: null, createdAt: '2026-01-01', sources: [], model: null, reviewed: true };
  it('that has not ended does not end in 1970', () => {
    expect(said(read(SavedRecord)(fact))).toEqual({ ...fact, text: 'Likes tea', space: 'work', since: new Date('2026-01-01'), createdAt: new Date('2026-01-01'), until: null, turns: [], saidAt: null });
    expect(said(read(SavedRecord)({ type: 'erased', key: 'k', hash: null, at: null, more: 1 }))).toEqual({ type: 'erased', key: 'k', hash: null, at: null });
  });
  it('without a day is refused', () => {
    const { until: _, ...rest } = fact;
    expect(said(read(SavedRecord)(rest))).toBe(`until: ${DAY}`);
    expect(said(read(SavedRecord)({ ...fact, since: 'yesterday' }))).toBe(`since: ${DAY}`);
  });
});

it('numbers and days may come as text', () => {
  expect(said(read(FactsQuery)({ limit: '20', offset: '', q: '', more: 'x' }))).toEqual({ limit: 20, offset: 0, q: '' });
  expect(said(read(RecallQuery)({ query: ' tea ', limit: '3' }))).toEqual({ query: 'tea', mode: 'search', exclude: [], limit: 3, budget: 4000 });
  expect(said(read(EventInput)({ session: 's\n1', turn: '1', user: 'x', at: '2026-01-01T10:00:00+08:00' }))).toEqual({ session: 's 1', turn: '1', user: 'x', assistant: '', external: false, at: new Date('2026-01-01T02:00:00Z') });
});

it.each([
  [FactsQuery, { limit: 'many' }, 'limit: Invalid input: expected number, received NaN'],
  [FactInput, { text: [], kind: 'x' }, 'text: Invalid input: expected string, received array; kind: Invalid option: expected one of "preference"|"profile"|"project"|"note"'],
  [FactInput, { text: ' \n ' }, 'text: Too small: expected string to have >=1 characters'],
  [FactInput, { text: 'x'.repeat(501) }, 'text: Too big: expected string to have <=500 characters'],
  [FactChange, { status: 'archived', project: null }, 'body: change a fact or archive it, not both at once'],
  [FactChange, { status: 'archived', kind: 'note' }, 'body: change a fact or archive it, not both at once'],
  [FactChange, null, 'body: Invalid input: expected object, received null'],
] as const)('%#: %o', (schema, input, words) => { expect(said(read<typeof FactInput | typeof FactChange | typeof FactsQuery>(schema)(input))).toBe(words); });

it('a model may answer with the agreed fields only, or a provider that is strict about it refuses the question', () => {
  const check = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    if ('type' in node && node.type === 'object') expect(node).toMatchObject({ additionalProperties: false, required: Object.keys((node as unknown as { properties: object }).properties) });
    expect(node).not.toHaveProperty('minimum');
    Object.values(node).forEach(check);
  };
  check(SCHEMA);
  expect(SCHEMA).toMatchObject({ required: ['facts', 'outdated', 'said_again'] });
});
