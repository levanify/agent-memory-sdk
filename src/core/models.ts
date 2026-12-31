/**
 * The optional models. Memory works without any: capture, search, the brief and explicit
 * "remember" call no model at all.
 *
 *   distiller  a small, cheap chat model that turns finished conversations into facts, in batches
 *   embedder   replaces the built-in search by meaning (core/meaning.ts), for languages other than English
 *   reranker   reads the best results again and puts them in a better order; runs on this machine (core/cross-encoder.ts)
 *
 * A program that has memory inside may bring its own, with promises. `bring` makes them into what the rest here uses.
 */
import { spawn } from 'node:child_process';
import { dropping } from '@agent-kit/product/effect/schema';
import { Effect, Redacted, Result, Schema } from 'effect';
import type { Provider, readProviders } from '../settings.js';
import { failure, MODEL_FAILURES, type ModelFailure, Problem, RejectedInput, UnusableAnswer } from './problem.js';

export interface Usage { inputTokens: number; outputTokens: number }
export interface Completion extends Usage { json: unknown }
interface Prompt { system: string; user: string; schema: object }
export interface Distiller {
  name: string;
  complete(input: Prompt): Promise<Completion>;
}
export interface Embedder {
  name: string;
  /** Null for a text it can make nothing of. */
  embed(texts: string[]): Promise<(number[] | null)[]>;
  /** Quick enough to run while a turn is being saved. */
  instant?: boolean;
}
export interface Reranker {
  name: string;
  /** False while it is still being fetched or loaded. */
  readonly ready: boolean;
  /** How well each passage answers the question, higher is better; null when it cannot say in time. Never throws. */
  score(question: string, passages: string[]): Promise<number[] | null>;
}

/** The same models inside this program. */
export interface Distils { readonly name: string; readonly complete: (input: Prompt) => Effect.Effect<Completion, ModelFailure> }
export interface Embeds { readonly name: string; readonly instant: boolean; readonly embed: (texts: string[]) => Effect.Effect<(number[] | null)[], ModelFailure> }
export interface Rereads { readonly name: string; readonly isReady: () => boolean; readonly score: (question: string, passages: string[]) => Effect.Effect<number[] | null> }

export const bring = {
  distiller: (given: Distiller): Distils => ({
    name: given.name, complete: (input) => Effect.tryPromise({ try: () => given.complete(input), catch: (e) => failure(given.name, e) }),
  }),
  embedder: (given: Embedder): Embeds => ({
    name: given.name, instant: given.instant === true, embed: (texts) => Effect.tryPromise({ try: () => given.embed(texts), catch: (e) => failure(given.name, e) }).pipe(
      Effect.filterOrFail(Array.isArray, () => new Problem({ ours: `${given.name} answered no list.` }))),
  }),
  reranker: (given: Reranker): Rereads => ({
    name: given.name, isReady: () => given.ready, score: (question, passages) => Effect.tryPromise({ try: () => given.score(question, passages), catch: (e) => failure(given.name, e) }).pipe(Effect.catchTag(MODEL_FAILURES, () => Effect.succeed(null))),
  }),
};

/** Settings that cannot be used are one more way in which a model fails. */
const asProviders = (settings: ReturnType<typeof readProviders>) => Effect.mapError(settings, ({ message }) => new Problem({ ours: message }));
type AsProviders = ReturnType<typeof asProviders>;

const MAX_OUTPUT = 8000;
const TIMEOUT_MS = 180_000;

/**
 * `anthropic/<model>`, `openai/<model>` (any OpenAI-compatible server through OPENAI_BASE_URL:
 * Azure, Ollama, vLLM, OpenRouter, Gemini, Bedrock), or `command:<program and arguments>`, which
 * gets the prompt on stdin. That last one lets a laptop reuse a signed-in CLI: `command:claude -p --model haiku`.
 */
export function distillerFrom(spec: string, settings: ReturnType<typeof readProviders>): Result.Result<Distils, UnknownModel> {
  const providers = asProviders(settings);
  if (spec.startsWith('command:')) return Result.succeed(command(spec.slice('command:'.length).trim(), providers));
  const [provider, model] = split(spec);
  if (provider === 'anthropic') return Result.succeed(anthropic(model, providers));
  if (provider === 'openai') return Result.succeed(openai(model, providers));
  return Result.fail(new UnknownModel({ message: `Unknown model "${spec}". Use anthropic/<model>, openai/<model> or command:<program>.` }));
}

/** Embeddings often live on a different server from chat, so OPENAI_EMBED_* wins for them when set. */
export function embedderFrom(spec: string, settings: ReturnType<typeof readProviders>): Result.Result<Embeds, UnknownModel> {
  const providers = asProviders(settings);
  const [provider, model] = split(spec);
  if (provider !== 'openai') return Result.fail(new UnknownModel({ message: `Unknown embedding model "${spec}". Use openai/<model>; set OPENAI_BASE_URL for other servers.` }));
  return Result.succeed({
    name: spec, instant: false,
    embed: Effect.fnUntraced(function* (texts) {
      const { openai: chat, embeddings } = yield* providers;
      const { url, headers } = yield* Effect.fromResult(openaiServer({ url: embeddings.url ?? chat.url, key: embeddings.key ?? chat.key }));
      const { data } = yield* post(spec, `${url}/embeddings`, headers, { model, input: texts }, OpenAiVectors);
      return data.toSorted((a, b) => a.index - b.index).map((d) => d.embedding);
    }),
  });
}
/** A setting names a model that there is no way to. */
export class UnknownModel extends Schema.TaggedError<UnknownModel, { readonly brand: unique symbol }>()('UnknownModel', { message: Schema.String }) {}

function split(spec: string): [string, string] {
  const i = spec.indexOf('/');
  return i < 0 ? [spec, ''] : [spec.slice(0, i), spec.slice(i + 1)];
}

function anthropic(model: string, providers: AsProviders): Distils {
  const name = `anthropic/${model}`;
  return {
    name,
    complete: Effect.fnUntraced(function* ({ system, user, schema }) {
      const { url, key } = (yield* providers).anthropic;
      if (!url && !key) return yield* noKey('ANTHROPIC');
      const r = yield* post(name, `${url?.replace(/\/$/, '') || 'https://api.anthropic.com'}/v1/messages`,
        { 'x-api-key': key ? Redacted.value(key) : '', 'anthropic-version': '2026-10-21' },
        { model, max_tokens: MAX_OUTPUT, system, messages: [{ role: 'user', content: user }], output_config: { format: { type: 'json_schema', schema } } },
        AnthropicAnswer);
      const usage = { inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens };
      if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') return yield* new UnusableAnswer({ ours: `The model stopped early (${r.stop_reason}).`, ...usage });
      return { json: yield* Effect.fromResult(parseJson(r.content.map((c) => c.text ?? '').join(''), usage)), ...usage };
    }),
  };
}

/**
 * Without a key the public address only answers 401, but by then it has the text. The usual cause is a
 * local model whose address got lost, and those words were never meant to leave the machine.
 */
const noKey = (provider: 'ANTHROPIC' | 'OPENAI') => new Problem({ ours: `${provider}_API_KEY is not set, nor ${provider}_BASE_URL for a server of your own. Nothing was sent.` });

function openaiServer({ url, key }: Provider): Result.Result<{ url: string; headers: Record<string, string> }, Problem> {
  if (!url && !key) return Result.fail(noKey('OPENAI'));
  const said = key && Redacted.value(key);
  // Azure reads `api-key`; everyone else reads the bearer token and ignores the other.
  return Result.succeed({ url: (url || 'https://api.openai.com/v1').replace(/\/$/, ''), headers: said ? { authorization: `Bearer ${said}`, 'api-key': said } : {} });
}

function openai(model: string, providers: AsProviders): Distils {
  const name = `openai/${model}`;
  return {
    name,
    complete: Effect.fnUntraced(function* ({ system, user, schema }) {
      const { url, headers } = yield* Effect.fromResult(openaiServer((yield* providers).openai));
      const r = yield* post(name, `${url}/chat/completions`, headers, {
        model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: { name: 'memory', strict: true, schema } },
      }, OpenAiAnswer);
      const choice = r.choices[0];
      const usage = { inputTokens: r.usage?.prompt_tokens ?? 0, outputTokens: r.usage?.completion_tokens ?? 0 };
      if (!choice?.message.content || choice.finish_reason === 'length') return yield* new UnusableAnswer({ ours: `The model stopped early (${choice?.message.refusal ? 'refusal' : choice?.finish_reason}).`, ...usage });
      return { json: yield* Effect.fromResult(parseJson(choice.message.content, usage)), ...usage };
    }),
  };
}

function command(line: string, providers: AsProviders): Distils {
  const [program = '', ...args] = line.split(/\s+/);
  const name = `command:${program}`;
  return {
    name,
    complete: Effect.fnUntraced(function* ({ system, user, schema }) {
      const prompt = `${system}\n\nAnswer with one JSON object that matches this schema, and nothing else:\n${JSON.stringify(schema)}\n\n${user}`;
      const { environment } = yield* providers;
      const out = yield* Effect.callback<string, ModelFailure>((resume) => {
        // The program may be an agent with our hooks installed; it must not record this as a conversation.
        const child = spawn(program, args, { env: { ...environment, AGENT_MEMORY_DISABLE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT_MS });
        let out = '';
        let err = '';
        child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
        child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
        child.on('error', (e) => resume(Effect.fail(failure(name, e))));
        child.on('close', (code) => resume(code === 0 ? Effect.succeed(out) : new Problem({ ours: `${program} ended with code ${code}`, theirs: err.slice(0, 300) })));
        child.stdin.on('error', () => {}); // The program may exit without reading; `close` reports why.
        child.stdin.end(prompt);
        return Effect.sync(() => { child.kill(); });
      });
      const usage = { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(out.length / 4) };
      return { json: yield* Effect.fromResult(parseJson(out, usage)), ...usage };
    }),
  };
}

const readJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
/** Models that ignore the schema option tend to wrap JSON in a code fence or a sentence. */
const parseJson = (text: string, usage: Usage): Result.Result<unknown, UnusableAnswer> =>
  Result.mapError(readJson(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)), () => new UnusableAnswer({ ours: 'The model did not answer with JSON.', ...usage }));

/** What we read of each answer. Providers add fields, and imitators leave some out. */
const AnthropicAnswer = dropping({
  stop_reason: Schema.NullOr(Schema.String), content: Schema.Array(dropping({ text: Schema.optional(Schema.String) })),
  usage: dropping({ input_tokens: Schema.Finite, output_tokens: Schema.Finite }),
});
const maybe = <S extends Schema.Top>(of: S) => Schema.optional(Schema.NullOr(of));
const OpenAiAnswer = dropping({
  choices: Schema.Array(dropping({ finish_reason: maybe(Schema.String), message: dropping({ content: maybe(Schema.String), refusal: maybe(Schema.String) }) })),
  usage: maybe(dropping({ prompt_tokens: Schema.optional(Schema.Finite), completion_tokens: Schema.optional(Schema.Finite) })),
});
const OpenAiVectors = dropping({ data: Schema.Array(dropping({ index: Schema.Finite, embedding: Schema.mutable(Schema.Array(Schema.Finite)).check(Schema.isMinLength(1)) })) });
/** How servers say that something went wrong. */
const readProblem = Schema.decodeUnknownResult(dropping({ error: Schema.Union([Schema.String, dropping({ message: Schema.String })]) }));

/** The input itself is to blame. */
const REJECTED = [400, 413, 422];
const post = Effect.fnUntraced(function* <S extends Schema.ConstraintDecoder<unknown>>(name: string, url: string, headers: Record<string, string>, body: object, shape: S) {
  const { status, ok, text } = yield* Effect.tryPromise({
    // One step, so that whoever stops waiting also stops an answer that is only half here.
    try: (signal) => fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    }).then((res) => res.text().then((text) => ({ status: res.status, ok: res.ok, text }))),
    catch: (e) => failure(name, e),
  });
  const { host } = new URL(url);
  if (!ok) {
    const said = { ours: `${host} answered ${status}`, theirs: text.slice(0, 300) };
    return yield* Effect.fail(REJECTED.includes(status) ? new RejectedInput(said) : new Problem(said));
  }
  const answer = Result.getOrUndefined(readJson(text));
  const parsed = Schema.decodeUnknownResult(shape)(answer);
  if (Result.isSuccess(parsed)) return parsed.success;
  // Some servers report a problem with status 200.
  const said = Result.getOrUndefined(readProblem(answer))?.error;
  return yield* new Problem({ ours: `${host} gave an answer of an unknown shape`, theirs: (typeof said === 'object' ? said.message : said ?? '').slice(0, 300) });
});

/** The models that the settings name. Nothing named is no distiller, and the built-in search by meaning. */
export const modelsFrom = Effect.fnUntraced(function* ({ llm, embed }: { llm?: string | undefined; embed?: string | undefined }, providers: ReturnType<typeof readProviders>) {
  return {
    distiller: llm ? yield* Effect.fromResult(distillerFrom(llm, providers)) : undefined,
    embedder: embed ? yield* Effect.fromResult(embedderFrom(embed, providers)) : undefined,
  };
});
