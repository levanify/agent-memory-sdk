/** Every setting of the server, read once when it starts, but for what reaches a model. See docs/self-hosting.md. What it cannot use it refuses, and never guesses at. */
import { settings } from '@agent-kit/product/effect';
import { Config, Effect, Option, Redacted, Result, Schema } from 'effect';
import { WHO_DECIDES } from './server/who-decides.js';

export const DEFAULT_PORT = 7490;
export const DEFAULT_MONTHLY_TOKENS = 5_000_000;
/** Credits for one million tokens. With a credit worth a cent, what a small model costs. */
export const DEFAULT_PRICE = { input: 100, output: 500 };

export class WrongSetting extends Schema.TaggedError<WrongSetting, { readonly brand: unique symbol }>()('WrongSetting', { message: Schema.String }) {}
const wrong = (message: string) => new WrongSetting({ message });
const from = Effect.fromResult;

/** An empty text is the same as none. */
const text = (name: string) => Config.option(Config.String(name)).pipe(Config.map(Option.getOrUndefined));
const secret = (name: string) => Config.option(Config.Redacted(name)).pipe(Config.map(Option.getOrUndefined));

/** Where a model is asked, and the key for it. */
export interface Provider { readonly url: string | undefined; readonly key: Redacted.Redacted | undefined }
export interface Providers {
  readonly anthropic: Provider; readonly openai: Provider; readonly embeddings: Provider;
  /** For a model that is a program on this computer. */
  readonly environment: NodeJS.ProcessEnv;
}
const provider = (name: string) => Config.all({ url: text(`${name}_BASE_URL`), key: secret(`${name}_API_KEY`) });
const readProviderSettings = settings({ anthropic: provider('ANTHROPIC'), openai: provider('OPENAI'), embeddings: provider('OPENAI_EMBED') });
/** Read again for each call of a model, so that a program can renew a key while it runs. */
export const readProviders = (env: NodeJS.ProcessEnv = process.env) =>
  Effect.suspend(() => Effect.map(readProviderSettings(env), (read): Providers => ({ ...read, environment: env })));

export interface ServerSettings {
  readonly database: string;
  readonly pool: number | undefined;
  readonly port: number;
  readonly host: string;
  readonly origin: string;
  readonly llm: string | undefined;
  readonly embed: string | undefined;
  /** Where the reranker is kept; unset when it is off. */
  readonly rerankFolder: string | undefined;
  readonly monthlyTokenLimit: number | null;
  /** Credits for a million model tokens. */
  readonly price: { readonly input: number; readonly output: number };
  /** Of those that say who people are, what is set. Null: nobody but whoever runs this on their own computer. */
  readonly people: Readonly<Record<string, string | undefined>> | null;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const isLoopback = (host: string): boolean => LOOPBACK.has(host.replace(/^\[|\]$/g, ''));

const readTexts = settings({
  port: text('PORT'), host: text('HOST'), origin: text('AGENT_MEMORY_ORIGIN'), database: text('AGENT_MEMORY_DATABASE_URL'), pool: text('AGENT_MEMORY_DB_POOL'),
  llm: text('AGENT_MEMORY_LLM'), embed: text('AGENT_MEMORY_EMBED'), rerank: text('AGENT_MEMORY_RERANK'), models: text('AGENT_MEMORY_MODELS'),
  limit: text('AGENT_MEMORY_MONTHLY_TOKENS'), credits: text('AGENT_MEMORY_CREDITS'),
  people: Config.all(Object.fromEntries(WHO_DECIDES.map((name) => [name, text(name)]))),
});

export const readSettings = Effect.fnUntraced(function* (env: NodeJS.ProcessEnv, defaults: { database: string; models: string }) {
  const given = yield* readTexts(env);
  const port = (yield* from(number('PORT', given.port))) ?? DEFAULT_PORT;
  const host = given.host ?? '127.0.0.1';
  const origin = yield* from(address(given.origin ?? `http://127.0.0.1:${port}`));
  const isAlone = isLoopback(host) && isLoopback(origin.hostname);
  if (origin.protocol !== 'https:' && !isLoopback(origin.hostname)) return yield* wrong(`AGENT_MEMORY_ORIGIN must start with https://, not "${origin.origin}". Keys and conversations would cross the network in the open.`);
  const isDecided = Object.values(given.people).some(Boolean);
  if (!isDecided && !isAlone) return yield* wrong('Say who may use this server: set AGENT_ACCESS_URL, AGENT_ACCESS_ID and AGENT_ACCESS_SECRET for several people, or OWNER_KEY for yourself alone. See docs/self-hosting.md.');
  const settings: ServerSettings = {
    database: given.database ?? defaults.database, pool: yield* from(number('AGENT_MEMORY_DB_POOL', given.pool, 1)),
    port, host, origin: origin.origin, llm: given.llm, embed: given.embed,
    rerankFolder: (yield* from(isOn('AGENT_MEMORY_RERANK', given.rerank))) ? given.models ?? defaults.models : undefined,
    monthlyTokenLimit: given.limit === 'none' ? null : (yield* from(number('AGENT_MEMORY_MONTHLY_TOKENS', given.limit))) ?? DEFAULT_MONTHLY_TOKENS,
    price: yield* from(price(given.credits)),
    people: isDecided ? given.people : null,
  };
  return settings;
});

const address = (value: string) => Result.try({ try: () => new URL(value), catch: () => new WrongSetting({ message: 'Invalid URL' }) });
/** Such as "100/500": for a million tokens in, and out. */
function price(value: string | undefined): Result.Result<ServerSettings['price'], WrongSetting> {
  if (!value) return Result.succeed(DEFAULT_PRICE);
  const [, input, output] = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(value) ?? [];
  if (!input || !output) return Result.fail(wrong(`AGENT_MEMORY_CREDITS must be two numbers such as 100/500, not "${value}".`));
  return Result.succeed({ input: Number(input), output: Number(output) });
}
const isOn = (name: string, value = 'off'): Result.Result<boolean, WrongSetting> =>
  (value === 'on' || value === 'off' ? Result.succeed(value === 'on') : Result.fail(wrong(`${name} must be "on" or "off", not "${value}".`)));
function number(name: string, value: string | undefined, least = 0): Result.Result<number | undefined, WrongSetting> {
  if (!value) return Result.succeed(undefined);
  const n = Number(value);
  return Number.isInteger(n) && n >= least ? Result.succeed(n) : Result.fail(wrong(`${name} must be a whole number${least ? ` from ${least}` : ''}, not "${value}".`));
}
