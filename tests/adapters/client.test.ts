import { expect, it } from 'vitest';
import { conversation, MemoryClient, MemoryHttpError } from '../../src/client/index.js';
import { fakeServer } from './helpers.js';

it('adds memory to a loop', async () => {
  const server = await fakeServer();
  const memory = new MemoryClient({ url: `${server.url}/`, token: 't' });
  const chat = conversation(memory, { session: 's1', project: 'shop' });
  const contexts: string[] = [];
  const model = async (context: string) => { contexts.push(context); return 'Fine.'; };
  expect(await chat.turn('Hello', model)).toBe('Fine.');
  await chat.turn('Again', model);
  expect(contexts).toEqual([`${server.brief.text}\n\n${server.recall.text}`, server.recall.text]);
  expect(server.calls.filter((c) => c.path === '/v1/recall').map((c) => c.body.exclude)).toEqual([['f_1'], ['f_1', 'f_2']]);
  expect([...server.turns.values()]).toMatchObject([{ user: 'Hello', assistant: 'Fine.', project: 'shop' }, { user: 'Again' }]);
});

it('never breaks the loop, and reports what went wrong', async () => {
  const server = await fakeServer();
  server.mode = 'error';
  const errors: unknown[] = [];
  const chat = conversation(new MemoryClient({ url: server.url, token: 't' }), { session: 's1', onError: (e) => errors.push(e) });
  expect(await chat.turn('Hello', async (context) => `[${context}]`)).toBe('[]');
  expect(errors).toHaveLength(3);
});

it('turns an error answer into a typed error', async () => {
  const server = await fakeServer();
  const error = await new MemoryClient({ url: server.url, token: 't' }).get('f_9').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(MemoryHttpError);
  expect(error).toMatchObject({ status: 404, code: 'not_found', message: 'no such path' });
});
