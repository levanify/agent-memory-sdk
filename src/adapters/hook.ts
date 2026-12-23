#!/usr/bin/env node
/**
 * The program agents run as a hook: `agent-memory hook <platform> <event>`, payload on stdin.
 *
 * It must never break or slow an agent. Whatever goes wrong, it prints nothing and exits 0 inside
 * its deadline. It starts on every prompt, so it loads only node builtins and the small files here.
 */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EventInput } from '../types.js';
import { MemoryClient } from '../client/index.js';
import { connectionFor, userHome, type Env } from './home.js';
import { HOOK_EVENTS, hostFor, obj, type HookEvent, type HookInput, type Host, type Payload } from './hosts/index.js';
import { projectName } from './project.js';
import { Session } from './session.js';
import { enqueue, flush } from './spool.js';

const DEADLINE_MS = 2500;
const BRIEF_TOKENS = 700;
const RECALL_TOKENS = 500;
const TRANSCRIPT_TAIL = 1024 * 1024;
const MAX_TEXT = 60_000; // The server keeps less.

/** Runs one hook and returns what to print. Never throws. */
export async function runHook(platform: string, event: string, stdin: string, env: Env = process.env): Promise<string> {
  const deadline = Date.now() + deadlineMs(env);
  const out = { text: '' };
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = handle(platform, event, stdin, env, deadline, out);
    // Losing the race still prints an answer that was ready before slower housekeeping began.
    await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, deadline - Date.now()); })]);
  } catch { /* Memory is a convenience; the agent is not. */ }
  clearTimeout(timer);
  return out.text;
}

const deadlineMs = (env: Env): number => Number(env.AGENT_MEMORY_TIMEOUT_MS) || DEADLINE_MS;

async function handle(platform: string, event: string, stdin: string, env: Env, deadline: number, out: { text: string }): Promise<void> {
  const host = hostFor(platform);
  if (!host || env.AGENT_MEMORY_DISABLE === '1' || !HOOK_EVENTS.includes(event as HookEvent)) return;
  const connection = connectionFor(host.id, env);
  if (!connection) return;
  const payload = obj(JSON.parse(stdin));
  const input = host.parse(payload, event as HookEvent);
  if (!input) return;
  // Requests end a little before the deadline, so that a failed one is still handled.
  const client = new MemoryClient({ ...connection, timeoutMs: Math.max(50, deadline - Date.now() - 100) });
  const run = new Run(host, payload, input, new Session(host.id, input.session, env), client, env, out);
  await run[event as HookEvent]();
}

class Run {
  constructor(
    private readonly host: Host, private readonly payload: Payload, private readonly input: HookInput,
    private readonly session: Session, private readonly client: MemoryClient, private readonly env: Env, private readonly out: { text: string },
  ) {}

  async start(): Promise<void> {
    await Promise.allSettled([this.brief(), this.flush()]);
  }

  private async brief(): Promise<void> {
    const inject = this.host.inject.start;
    if (inject) {
      const brief = await this.client.brief({ project: this.project(), session: this.input.session, budget: BRIEF_TOKENS });
      // A start can also be a compaction or a clear, which removed what was shown before.
      this.session.state.shown = brief.ids;
      this.session.save();
      this.print(inject, brief.text);
      this.session.prune();
    }
  }

  async prompt(): Promise<void> {
    if (this.input.prompt === undefined) return;
    const prompt = clean(this.input.prompt);
    const { state } = this.session;
    const last = state.turn;
    // A prompt that never got its answer (interrupted, queued, or typed while the agent worked) belongs
    // to the turn that does.
    const same = last !== undefined && last.user !== '' && last.user.endsWith(prompt);
    const open = last && (!last.done || (this.input.turn !== undefined && last.id === this.input.turn) || (last.unfinished && same)) ? last : undefined;
    if (open && same && !this.input.external) return; // The host reported the same prompt again.
    if (!open) this.session.clearExternal();
    state.turn = {
      id: this.input.turn ?? open?.id ?? `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`,
      user: clip([open?.user, prompt].filter(Boolean).join('\n\n')),
      at: open?.at ?? new Date().toISOString(), done: false, external: open?.external || this.input.external,
    };
    this.session.save();
    await Promise.allSettled([this.recall(prompt), this.flush()]);
  }

  private async recall(prompt: string): Promise<void> {
    const { state } = this.session;
    const inject = this.host.inject.prompt;
    if (!inject || !prompt) return;
    const found = await this.client.recall({
      query: prompt.slice(0, 20_000), mode: 'auto', project: this.project(), session: this.input.session, exclude: state.shown, budget: RECALL_TOKENS,
    });
    if (found.items.length) {
      this.session.show(found.items.map((i) => i.id));
      this.session.save();
      this.print(inject, found.text);
    }
  }

  async tool(): Promise<void> { this.session.markExternal(); }

  async response(): Promise<void> {
    const turn = this.ownTurn();
    // Without a saved prompt there is still an answer worth keeping.
    this.session.state.turn = { ...(turn ?? { id: this.input.turn ?? '', user: '', at: new Date().toISOString(), done: false }), assistant: clean(this.input.assistant ?? '') };
    this.session.save();
  }

  async stop(): Promise<void> {
    const { host, input, session } = this;
    const turn = this.ownTurn();
    const known = input.assistant ?? turn?.assistant;
    const seen = host.transcript && (host.transcript.always || !known) ? readTurn(host.transcript.line, input.transcript, this.env) : {};
    const user = turn ? turn.user : clean(input.prompt ?? '');
    const assistant = clean(known ?? seen.assistant ?? '');
    if (user || assistant) {
      const event: EventInput = {
        session: input.session.slice(0, 200),
        // Must come out the same if the host reports this end twice; the server replaces the turn then.
        turn: input.turn || turn?.id || createHash('sha256').update(`${user}\0${assistant}`).digest('hex').slice(0, 24),
        user, assistant, at: turn?.at ?? new Date().toISOString(), project: this.project(),
        external: Boolean(turn?.external || input.external || session.external || seen.external),
      };
      enqueue(host.id, event, this.env);
    }
    if (turn) {
      turn.done = true;
      turn.unfinished = input.unfinished;
      session.save();
    }
    await this.flush();
  }

  /** The saved turn, unless the host says a different one is ending because its prompt never reached us. */
  private ownTurn() {
    const { turn } = this.session.state;
    return turn && (!this.input.turn || turn.id === this.input.turn) ? turn : undefined;
  }

  private project(): string | undefined { return projectName(this.input.cwd); }
  private flush(): Promise<void> { return flush(this.host.id, this.client, this.env); }

  private print(inject: (context: string, payload: Payload) => unknown, text: string): void {
    const output = text ? inject(fit(text, this.host.maxChars), this.payload) : undefined;
    if (output) this.out.text = JSON.stringify(output);
  }
}

/** Hosts put our text into prompts and transcripts. Saving it again would make memory feed on itself. */
const clean = (text: string): string => clip(text.replace(/<agent-memory\b[^>]*>[\s\S]*?<\/agent-memory>/gi, '').trim());

const clip = (text: string): string =>
  (text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT / 2)}\n[...]\n${text.slice(-MAX_TEXT / 2)}`);

/** The budget we ask for is far below every host's limit. This holds even if the server ignores it. */
function fit(text: string, max: number): string {
  const end = '\n</agent-memory>';
  return text.length <= max ? text : text.slice(0, text.lastIndexOf('\n', max - end.length)) + end;
}

/** The last answer in the host's own session file, and whether that turn searched the web. */
function readTurn(line: NonNullable<Host['transcript']>['line'], path: string | undefined, env: Env): { assistant?: string; external?: boolean } {
  const turn: { assistant?: string; external?: boolean } = {};
  if (!path) return turn;
  for (const text of tail(path.replace(/^~(?=[/\\])/, userHome(env)))) {
    let record: Payload;
    try { record = obj(JSON.parse(text)); } catch { continue; } // The first line is usually cut.
    const said = line(record);
    if (said.user) { delete turn.assistant; delete turn.external; }
    if (said.assistant) turn.assistant = said.assistant;
    if (said.external) turn.external = true;
  }
  return turn;
}

function tail(path: string): string[] {
  let file: number;
  try { file = openSync(path, 'r'); } catch { return []; }
  try {
    const { size } = fstatSync(file);
    const buffer = Buffer.alloc(Math.min(size, TRANSCRIPT_TAIL));
    const read = readSync(file, buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString('utf8', 0, read).split('\n');
  } finally { closeSync(file); }
}

/** The process around runHook: stdin in, stdout out, always exit 0, always on time. */
export async function hookMain(platform: string, event: string, env: Env = process.env): Promise<never> {
  // Also covers a host that never closes stdin. The margin lets runHook reach its own deadline first.
  setTimeout(() => process.exit(0), deadlineMs(env) + 200);
  let out = '';
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    out = await runHook(platform, event, Buffer.concat(chunks).toString('utf8'), env);
  } catch { /* As above. */ }
  if (out) await new Promise((done) => process.stdout.write(out, done));
  process.exit(0);
}

if (process.argv[1] && isMain(process.argv[1])) void hookMain(process.argv[2] ?? '', process.argv[3] ?? '');

function isMain(script: string): boolean {
  try { return realpathSync(script) === fileURLToPath(import.meta.url); } catch { return false; }
}
