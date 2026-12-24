/** The two provider formats, against a stand-in for the network. */
import { afterEach, expect, it, vi } from 'vitest';
import { distillerFrom, embedderFrom } from '../src/core/models.js';

const asked: { url: string; headers: Record<string, string>; body: any }[] = [];
function answer(body: unknown, status = 200) {
  asked.length = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    asked.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    return new Response(JSON.stringify(body), { status });
  });
}
afterEach(() => { vi.unstubAllGlobals(); });
const ask = { system: 'Be brief', user: 'Hello', schema: { type: 'object' } };

it('speaks to Anthropic', async () => {
  answer({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"a":1}' }], usage: { input_tokens: 5, output_tokens: 2 } });
  expect(await distillerFrom('anthropic/some-model', { ANTHROPIC_API_KEY: 'test' })!.complete(ask)).toEqual({ json: { a: 1 }, inputTokens: 5, outputTokens: 2 });
  expect(asked[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': 'test' }, body: { model: 'some-model', system: 'Be brief' } });
});

it('speaks to OpenAI and to anything that imitates it', async () => {
  answer({ choices: [{ finish_reason: 'stop', message: { content: '```json\n{"a":1}\n```' } }] });
  expect(await distillerFrom('openai/qwen', { OPENAI_BASE_URL: 'http://localhost:11434/v1/' })!.complete(ask)).toMatchObject({ json: { a: 1 } });
  expect(asked[0]).toMatchObject({ url: 'http://localhost:11434/v1/chat/completions', body: { model: 'qwen' } });
  answer({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] });
  expect(await embedderFrom('openai/e', { OPENAI_API_KEY: 'test' })!.embed(['a', 'b'])).toEqual([[1, 0], [0, 1]]);
});

it('says what a provider answered when it is not what was agreed', async () => {
  answer({ error: { message: 'model not loaded' } });
  for (const work of [
    () => distillerFrom('anthropic/m', { ANTHROPIC_API_KEY: 'test' })!.complete(ask),
    () => distillerFrom('openai/m', { OPENAI_API_KEY: 'test' })!.complete(ask),
    () => embedderFrom('openai/m', { OPENAI_API_KEY: 'test' })!.embed(['a']),
  ]) await expect(work()).rejects.toThrow(/model not loaded/);
});

it('sends nobody\'s words to a public provider without a key: the address of a local model was probably lost', async () => {
  answer({});
  for (const work of [
    () => distillerFrom('openai/qwen', {})!.complete(ask),
    () => embedderFrom('openai/qwen', {})!.embed(['a']),
    () => distillerFrom('anthropic/m', {})!.complete(ask),
  ]) await expect(work()).rejects.toThrow(/_API_KEY/);
  expect(asked).toEqual([]);
});
