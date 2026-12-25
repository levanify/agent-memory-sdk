# agent-memory-sdk

**One memory you own, shared by every AI agent you use.** Tell Claude Code something, and Codex knows it. Run it on your laptop, on your own cloud, or as a service for many people. It is the same program.

```
Claude Code ─┐ hooks                                    ┌─ brief when a session starts
Codex ───────┤ every finished turn   ┌───────────────┐  ├─ recall before a prompt, if it clearly matches
Antigravity ─┼──────────────────────▶│ your Postgres │──┤
Cursor ──────┘                       │ or laptop file│  └─ recall · remember · forget (MCP tools)
ChatGPT, Claude, Grok, Manus ── MCP ▶└───────────────┘
```

![The dashboard: what your agents remember, and what needs a decision from you](docs/images/memory.png)

It works and is tested, but it is new. See [what is proven and what is not](#what-is-proven-and-what-is-not).

## Start

You need Node 22.12 or later.

```bash
npm install -g https://github.com/levanify/agent-memory-sdk/releases/latest/download/agent-memory-sdk.tgz
```

```bash
agent-memory start
```

```bash
agent-memory connect claude-code
```

```bash
agent-memory connect codex
```

Start a new session in each and carry on as usual. `agent-memory dashboard` shows what is stored. `agent-memory import claude-code` reads your earlier conversations, and `connect <platform> --dry-run` shows every file it would change first. `disconnect` takes exactly those changes out again.

That stores and finds every turn, and calls no model. To also have facts written for you, name a small model:

```bash
agent-memory stop && agent-memory start --llm "command:claude -p --model haiku"
```

For better search, let a small neural model on your computer reread the results. It is free and sends nothing anywhere. It fetches about 440 MB once and adds a few seconds to a search that an agent asks for, and nothing to the hooks. It is meant for a Mac with Apple silicon; [other computers](docs/self-hosting.md#better-search-with-a-local-model) need four fast cores.

```bash
agent-memory stop && agent-memory start --rerank on
```

For facts, `anthropic/claude-haiku-5-5` and `openai/<model>` work too, with an API key in the environment. `openai/` covers any compatible server, such as Azure, Ollama or vLLM.

## What it connects to

| Platform | How | What you get |
|---|---|---|
| Claude Code, Codex, Antigravity, Gemini CLI, GitHub Copilot CLI, Muse Code | hooks and MCP | Every turn is saved. The brief and clear matches are added on their own. |
| Cursor (Grok Build desktop) | hooks and MCP | Every turn is saved. The brief is added on its own; later recall is up to the model. |
| ChatGPT, Claude apps, Claude Duet, Grok, Grok Bot, Gemini app, Manus, Muse | MCP | The model decides when to recall and what to save. Needs a server with a public https address and Agent Access. |
| Your own agent | [client library](docs/integrate.md) or HTTP | Whatever you build. |

`agent-memory connect <platform>` does the work or prints the steps. No chat app lets an outside service record its conversations, so memory there is partial by nature. You can import ChatGPT and Claude exports.

## How it works

1. **Turns are the truth.** Each finished turn is stored word for word, once, with where it came from. No model runs, so saving costs nothing and loses nothing.
2. **Search does the remembering.** It goes by words in any language, by meaning in English and by dates such as "last Tuesday". All of it runs inside the server, without a model or a key.
3. **Facts are a convenience.** When enough turns have gathered, one call to a small model reads them together and writes down the few facts worth keeping. Each fact is one dated sentence that links to its turns. A change closes the old fact and keeps it as history. No summary is ever rewritten from itself.
4. **Agents see little.** A brief of about 700 tokens at the start, then a memory only when it clearly fits the prompt. If the server is slow or down, the agent carries on without it, and the turn is sent later.
5. **Trust comes from the channel.** What you typed outranks what an agent wrote, which outranks what came from a web page. A weaker source cannot replace a stronger one. The conflict waits for you.
6. **You are in charge.** Keep work and personal life in separate spaces, mute an agent and all it wrote, export everything, or erase a conversation along with every fact drawn from it.

More in [docs/architecture.md](docs/architecture.md).

## What it costs

| | Per person per month, at 50 turns a day |
|---|---|
| Storing and searching | your database |
| Distilling with a small model | about $0.04 to $0.12 |
| *For comparison: a model call on every message* | *about $0.78* |
| *For comparison: an LLM-written wiki* | *about $0.90* |

These are estimates at December 2026 prices, with the arithmetic in the [research report](reports/Portable%20agent%20memory%20system.md). A monthly token limit per person (5 million by default) caps the bill.

## Run it for yourself or for others

```bash
docker compose up -d
```

One stateless container and one Postgres with the `vector` extension, once `.env` says who may use it. [docs/self-hosting.md](docs/self-hosting.md) covers that, AWS, Azure, Google Cloud and backups. For one person, a key is enough. For several, or for chat apps, people sign in through Agent Access, which also decides what each agent may do. Everyone has a memory of their own, and one more in each organization they belong to; nobody else sees either. There is no separate paid edition with other code.

## Set up Agent Access

[Agent Access](https://github.com/levanify/agent-access-sdk) is a small server of its own. It keeps the accounts, groups and invitations for every Agent Kit product, so people sign in once for all of them. You need it when several people use one server, or for chat apps such as ChatGPT and Claude. Alone, an owner key is enough.

**1. Start Agent Access**

```sh
git clone https://github.com/levanify/agent-access-sdk.git
cd agent-access-sdk
pnpm install
pnpm dev
```

It prints its address, http://localhost:8788, and an owner key. Sign in with the key, and give your name and email address. You now run this server.

**2. Connect Agent Memory**

In Agent Access open **Projects**, and fill in **Connect a project**:

| Field | On your own computer | On a server |
| --- | --- | --- |
| Name | Agent Memory | Agent Memory |
| Address | `http://127.0.0.1:7490` | `https://memory.example.com` |
| Sign-in address | `http://127.0.0.1:7490/access/callback` | `https://memory.example.com/access/callback` |
| MCP address | `http://127.0.0.1:7490/mcp` | `https://memory.example.com/mcp` |
| Agents may be allowed to | `read`, `write` | the same |

Press **Connect**. It shows three settings, and the secret only this once.

**3. Give Agent Memory the three settings**

With the values you got:

```sh
export AGENT_ACCESS_URL=http://localhost:8788
export AGENT_ACCESS_ID=project_…
export AGENT_ACCESS_SECRET=secret_…
agent-memory serve
```

Open http://127.0.0.1:7490 and sign in. You go to Agent Access, and come back signed in.

**4. Bring people in**

In Agent Access, make an organization and invite people to it by email address. A memory is never shared. Each person has one of their own, and one more in each organization they are in.

**5. Connect an agent**

```sh
agent-memory connect codex --url http://127.0.0.1:7490
```

It asks for a key. Make one in Agent Access, under **Your agents**. A chat app needs only the MCP address, and sends its person to sign in.

**Good to know**

- Set only one of `AGENT_ACCESS_…`, `HOST_APP_…` and `OWNER_KEY`. With two of them the server does not start.
- Decide before you begin to work. With another one of the three, people get other IDs, and cannot open what they made before.
- Outside your own computer both servers need an `https://` address. Set `AGENT_MEMORY_ORIGIN` to the one of the memory. [Run Agent Access](https://github.com/levanify/agent-access-sdk/blob/main/docs/self-hosting.md) has its settings, with sign-in by Google or a company account.
- With `docker compose`, put the three settings in `.env`. In Docker, `localhost` is the container itself, so give Agent Access an address that the container can reach too.
- Whoever is removed in Agent Access loses access here within about a minute.

## What is proven and what is not

**Answers.** On 224 questions of [LongMemEval-S](https://github.com/xiaowu0162/LongMemEval) that we never tuned on, each with about 50 past conversations, a small model (Claude Haiku 5.5) answered from one recall of about 1,460 tokens:

| | Right answers |
|---|---|
| No memory (120 of the questions) | 1.7% |
| agent-memory 0.1.0 | 62.5% |
| **agent-memory 0.2.0** | **75.9%** |
| Given exactly the right conversations in full | 85.3% |

This has not been measured again since. What an agent gets to read has improved: in 0.4.0 a recall holds everything the answer rests on for 90.6% of these questions, up from 74.1%, in about 3,500 tokens.

**Search.** On all 470 questions. No row here needs a key or calls a paid model:

| Right conversation found | in first place | in the top 5 | all of them in the top 5 |
|---|---|---|---|
| **agent-memory 0.3.0, with its local reranker** | 97.0% | 99.8% | 96.6% |
| **agent-memory 0.4.0, as it comes** | 90.9% | 98.1% | 88.9% |
| MemPalace, hybrid v4 (424 questions) | 90.1% | 98.3% | 88.7% |
| agentmemory 0.9.40, words only | 87.2% | 97.4% | 87.0% |
| Plain Postgres full-text search | 68.3% | 93.4% | 76.4% |

The best result we have found published is 100% and 96.0% in the last two columns, by a system that pays for embeddings and reranking. With the reranker we are level with that, for free: one question behind in the one, two or three ahead in the other. As it comes, without the reranker, search is level with the best free systems. All of this is in English. How everything was run, including where it does badly, is in [evals](evals/README.md).

**Real agents.** Claude Code saved a decision through its hooks, and a new session elsewhere answered from it with every tool switched off. The real Codex program received the same memory and saved its own turn, with a stand-in for OpenAI's model.

**Not proven.** The other platforms are built from their documentation and tested against recorded payloads, not live. No chat app has been connected to a public server yet. Nobody has run this with thousands of users.

## Should you use this?

Look at the alternatives first. [Hindsight](https://github.com/hindsightai/hindsight), [Mem0](https://github.com/mem0ai/mem0), [Honcho](https://github.com/plastic-labs/honcho) and [ai-memory](https://github.com/akitaonrails/ai-memory) are older, larger and good. This project is for you if you want this combination: one memory per person across tools, your raw conversations kept for good, erasing that reaches derived facts, a permissive licence, and little enough code to read. Our [comparison](reports/Portable%20agent%20memory%20system.md) says plainly that this gap is narrow.

## Development

```bash
pnpm install && pnpm test
```

Tests run on an embedded Postgres; set `TEST_DATABASE_URL` to use a server. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

[Apache-2.0](LICENSE). Not affiliated with any of the companies named here.
