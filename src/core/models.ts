/**
 * The optional models. Memory works without any: capture, search, the brief and explicit
 * "remember" call no model at all.
 *
 *   distiller  a small, cheap chat model that turns finished conversations into facts, in batches
 *   embedder   replaces the built-in search by meaning (core/meaning.ts), for languages other than English
 *   reranker   reads the best results again and puts them in a better order; runs on this machine (core/cross-encoder.ts)
 */
import { spawn } from 'node:child_process';
import { dropping } from '@agent-kit/product/effect/schema';
import { Result, Schema } from 'effect';
import { Problem } from './problem.js';

export interface Usage { inputTokens: number; outputTokens: number }
export interface Completion extends Usage { json: unknown }
export interface Distiller {
  name: string;
  complete(input: { system: string; user: string; schema: object }): Promise<Completion>;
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

/** The model answered, but not usefully: refused, cut off or not JSON. Asking again the same way will not help. */
export class UnusableAnswer extends Problem implements Usage {
  override name = 'UnusableAnswer';
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** It was paid for all the same. */
  constructor(message: string, usage: Usage = { inputTokens: 0, outputTokens: 0 }) {
    super(message);
    this.inputTokens = usage.inputTokens;
    this.outputTokens = usage.outputTokens;
  }
}
/** The provider refused this very input, for example because it is too long. */
export class RejectedInput extends Problem { override name = 'RejectedInput'; }

const MAX_OUTPUT = 8000;
const TIMEOUT_MS = 180_000;

/**
 * `anthropic/<model>`, `openai/<model>` (any OpenAI-compatible server through OPENAI_BASE_URL:
 * Azure, Ollama, vLLM, OpenRouter, Gemini, Bedrock), or `command:<program and arguments>`, which
 * gets the prompt on stdin. That last one lets a laptop reuse a signed-in CLI: `command:claude -p --model haiku`.
 */
export function distillerFrom(spec: string | undefined, env = process.env): Distiller | null {
  if (!spec) return null;
  if (spec.startsWith('command:')) return command(spec.slice('command:'.length).trim());
  const [provider, model] = split(spec);
  if (provider === 'anthropic') return anthropic(model, env);
  if (provider === 'openai') return openai(model, env);
  throw new Error(`Unknown model "${spec}". Use anthropic/<model>, openai/<model> or command:<program>.`);
}

export function embedderFrom(spec: string | undefined, env = process.env): Embedder | null {
  if (!spec) return null;
  const [provider, model] = split(spec);
  if (provider !== 'openai') throw new Error(`Unknown embedding model "${spec}". Use openai/<model>; set OPENAI_BASE_URL for other servers.`);
  return {
    name: spec,
    embed: async (texts) => {
      const { url, headers } = openaiServer(env, 'EMBED');
      const r = await post(`${url}/embeddings`, headers, { model, input: texts }, OpenAiVectors);
      return r.data.toSorted((a, b) => a.index - b.index).map((d) => d.embedding);
    },
  };
}

function split(spec: string): [string, string] {
  const i = spec.indexOf('/');
  return i < 0 ? [spec, ''] : [spec.slice(0, i), spec.slice(i + 1)];
}

function anthropic(model: string, env: NodeJS.ProcessEnv): Distiller {
  return {
    name: `anthropic/${model}`,
    complete: async ({ system, user, schema }) => {
      const own = env.ANTHROPIC_BASE_URL?.replace(/\/$/, '');
      if (!own && !env.ANTHROPIC_API_KEY) throw new Problem(noKey('ANTHROPIC'));
      const r = await post(`${own || 'https://api.anthropic.com'}/v1/messages`,
        { 'x-api-key': env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2026-10-21' },
        { model, max_tokens: MAX_OUTPUT, system, messages: [{ role: 'user', content: user }], output_config: { format: { type: 'json_schema', schema } } },
        AnthropicAnswer);
      const usage = { inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens };
      if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens') throw new UnusableAnswer(`The model stopped early (${r.stop_reason}).`, usage);
      return { json: parseJson(r.content.map((c) => c.text ?? '').join(''), usage), ...usage };
    },
  };
}

/**
 * Without a key the public address only answers 401, but by then it has the text. The usual cause is a
 * local model whose address got lost, and those words were never meant to leave the machine.
 */
const noKey = (provider: 'ANTHROPIC' | 'OPENAI') => `${provider}_API_KEY is not set, nor ${provider}_BASE_URL for a server of your own. Nothing was sent.`;

/** Embeddings often live on a different server from chat, so OPENAI_EMBED_* wins for them when set. */
function openaiServer(env: NodeJS.ProcessEnv, use?: 'EMBED'): { url: string; headers: Record<string, string> } {
  const own = (use && env.OPENAI_EMBED_BASE_URL) || env.OPENAI_BASE_URL;
  const key = (use && env.OPENAI_EMBED_API_KEY) || env.OPENAI_API_KEY;
  if (!own && !key) throw new Problem(noKey('OPENAI'));
  // Azure reads `api-key`; everyone else reads the bearer token and ignores the other.
  return { url: (own || 'https://api.openai.com/v1').replace(/\/$/, ''), headers: key ? { authorization: `Bearer ${key}`, 'api-key': key } : {} };
}

function openai(model: string, env: NodeJS.ProcessEnv): Distiller {
  return {
    name: `openai/${model}`,
    complete: async ({ system, user, schema }) => {
      const { url, headers } = openaiServer(env);
      const r = await post(`${url}/chat/completions`, headers, {
        model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: { name: 'memory', strict: true, schema } },
      }, OpenAiAnswer);
      const choice = r.choices[0];
      const usage = { inputTokens: r.usage?.prompt_tokens ?? 0, outputTokens: r.usage?.completion_tokens ?? 0 };
      if (!choice?.message.content || choice.finish_reason === 'length') throw new UnusableAnswer(`The model stopped early (${choice?.message.refusal ? 'refusal' : choice?.finish_reason}).`, usage);
      return { json: parseJson(choice.message.content, usage), ...usage };
    },
  };
}

function command(line: string): Distiller {
  const [program, ...args] = line.split(/\s+/);
  return {
    name: `command:${program}`,
    complete: ({ system, user, schema }) => new Promise((resolve, reject) => {
      const prompt = `${system}\n\nAnswer with one JSON object that matches this schema, and nothing else:\n${JSON.stringify(schema)}\n\n${user}`;
      // The program may be an agent with our hooks installed; it must not record this as a conversation.
      const child = spawn(program!, args, { env: { ...process.env, AGENT_MEMORY_DISABLE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT_MS });
      let out = '';
      let err = '';
      child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
      child.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) return reject(new Problem(`${program} ended with code ${code}`, err.slice(0, 300)));
        try {
          const usage = { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(out.length / 4) };
          resolve({ json: parseJson(out, usage), ...usage });
        } catch (e) { reject(e); }
      });
      child.stdin.on('error', () => {}); // The program may exit without reading; `close` reports why.
      child.stdin.end(prompt);
    }),
  };
}

function parseJson(text: string, usage: Usage): unknown {
  // Models that ignore the schema option tend to wrap JSON in a code fence or a sentence.
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  try { return JSON.parse(text.slice(from, to + 1)); } catch { throw new UnusableAnswer('The model did not answer with JSON.', usage); }
}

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

async function post<S extends Schema.ConstraintDecoder<unknown>>(url: string, headers: Record<string, string>, body: object, shape: S): Promise<S['Type']> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    const problem = [`${new URL(url).host} answered ${res.status}`, (await res.text()).slice(0, 300)] as const;
    throw [400, 413, 422].includes(res.status) ? new RejectedInput(...problem) : new Problem(...problem);
  }
  const text = await res.text();
  let answer: unknown;
  try { answer = JSON.parse(text); } catch { /* Then it is not the shape either. */ }
  const parsed = Schema.decodeUnknownResult(shape)(answer);
  if (Result.isSuccess(parsed)) return parsed.success;
  // Some servers report a problem with status 200.
  const said = Result.getOrUndefined(readProblem(answer))?.error;
  throw new Problem(`${new URL(url).host} gave an answer of an unknown shape`, (typeof said === 'object' ? said.message : said ?? '').slice(0, 300));
}
