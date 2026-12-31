# Running a server

A server is needed when several people use it, or when chat apps such as ChatGPT should reach your memory: they call from the vendor's cloud, so the address must be public and https.

You run one container and one Postgres 16 or later with the [`vector`](https://github.com/pgvector/pgvector) extension. The container keeps no state, so run as many as you like. It creates and upgrades its own tables.

## With Docker

```bash
git clone https://github.com/levanify/agent-memory-sdk && cd agent-memory-sdk
```

Write a password for the database into `.env`, and who may use the server, which the next part explains. For yourself alone:

```bash
printf 'POSTGRES_PASSWORD=%s\nOWNER_KEY=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > .env && docker compose up -d
```

Put a proxy with TLS in front (Caddy, nginx, a cloud load balancer) and set `AGENT_MEMORY_ORIGIN` in `.env` to the public address.

## Who may use it

Choose exactly one. Without any, the server starts only for your own computer: at an address that nobody else can reach, with a key it makes for you and prints.

**You alone.** Set `OWNER_KEY` to a long random text, and sign in with it. On each of your computers:

```bash
agent-memory login https://memory.example.com
```

```bash
agent-memory connect claude-code
```

A computer that should not hold the owner key gets only the key for agents, which the dashboard shows: `agent-memory connect codex --url https://memory.example.com` asks for it. All your agents share that one key. If it changes, turns that still wait on a computer under the old key are held there and not sent, because on such a server only the key says whose memory it is. Apps that insist on signing in, such as ChatGPT and Claude, cannot use such a server.

**Several people, or chat apps.** Run [Agent Access](https://github.com/levanify/agent-access-sdk), [connect this server to it](../README.md#set-up-agent-access), and set the three values it gives you:

| Variable | |
|---|---|
| `AGENT_ACCESS_URL` | Where Agent Access runs. |
| `AGENT_ACCESS_ID`, `AGENT_ACCESS_SECRET` | What it knows this server by. |

People sign in there, with whatever it offers, and allow their agents there. An agent on a computer gets a key from its page of agents: `agent-memory connect codex --url https://memory.example.com` asks for it. A chat app only needs the address `https://memory.example.com/mcp`, and sends its person to sign in. Either is allowed for one organization or for "only me", to read or also to change, until its person takes that away.

Everyone has a memory of their own and one more in each organization they are in, and chooses between them at the top of the dashboard. They are never mixed, and never shared, not even with an admin of the organization. Somebody who leaves an organization no longer gets to what they kept there. It stays in the database, and is there again if they return.

**The accounts of an app you already have.** Set `HOST_APP_URL` and `HOST_APP_SECRET`. The documentation of Agent Access says what your app has to answer.

### Credits

Where Agent Access counts credits for organizations, distilling uses them. The most a call can cost is held before the model runs, and what it used is taken afterwards from the person whose memory it is. `AGENT_MEMORY_CREDITS` says how many credits a million tokens cost, in and out. The default is `100/500`: with a credit worth one cent, that is what Claude Haiku costs. When the credits are used up the turns wait, and searching goes on. Memories that belong to no organization use no credits; `AGENT_MEMORY_MONTHLY_TOKENS` limits those too.

## On a cloud

| | Container | Postgres | `vector` |
|---|---|---|---|
| AWS | ECS Fargate or App Runner | RDS or Aurora PostgreSQL | available |
| Azure | Container Apps | Database for PostgreSQL, Flexible Server | add `VECTOR` to the server parameter `azure.extensions` first |
| Google Cloud | Cloud Run, with CPU always allocated and at least one instance | Cloud SQL for PostgreSQL | available |

The background work runs inside the container, so do not let it scale to zero. Add `?sslmode=verify-full` to the database address where your provider supports it. Health check: `GET /healthz`.

The database needs a login of its own that owns it and has `CREATEROLE`. It needs no other rights, but pgvector is often left to an admin. Your admin runs this once:

```sql
create role agent_memory login createrole password '...';
create database agent_memory owner agent_memory;
\c agent_memory
create extension vector;
```

If another login on the same server already runs Agent Memory, also run `grant agent_memory_app to agent_memory with admin option;`. A pooler such as PgBouncer may stand in between, also in transaction mode. Several containers may start at the same moment.

We tested the container with Compose, and the database with a login that only owns it. We have not run it on each of these clouds.

## Settings

| Variable | |
|---|---|
| `AGENT_MEMORY_DATABASE_URL` | `postgres://...`. Without it, an embedded database in `~/.agent-memory/data`. |
| `AGENT_MEMORY_ORIGIN` | Public address, for example `https://memory.example.com`. |
| `HOST`, `PORT` | Where to listen. Default `127.0.0.1` and `7490`. With Compose, `PORT` in `.env` is the port on your machine. |
| `AGENT_MEMORY_LLM` | Model for distilling: `anthropic/<model>`, `openai/<model>` or `command:<program>`. Unset: no distilling. |
| `AGENT_MEMORY_EMBED` | `openai/<model>` replaces the built-in search by meaning, which knows English only. Every turn is then sent to that model. |
| `AGENT_MEMORY_RERANK` | `on` fetches a small neural model once and uses it to put search results in a better order. See below. Default `off`. |
| `AGENT_MEMORY_MODELS` | Where that model is kept. Default `~/.agent-memory/models`. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | For the above. Without a key, nothing is sent to these two providers. |
| `OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL` | A compatible server of your own, such as Ollama, vLLM or a gateway. `OPENAI_EMBED_BASE_URL` and `OPENAI_EMBED_API_KEY` override it for embeddings. |
| `AGENT_MEMORY_MONTHLY_TOKENS` | Distilling limit per person per month. Default 5,000,000; `none` for no limit. |
| `AGENT_MEMORY_DB_POOL` | Most database connections per container. Default 5. |
| `AGENT_MEMORY_CREDITS` | Credits for a million tokens of distilling, in and out. Default `100/500`. |

### On your own computer

`agent-memory start` keeps its options and the settings above that are not secret, so the server comes back the same when an agent restarts it after a reboot. It takes none of them from the app a hook runs in, and it never writes down an API key. If your key is only set in a terminal, run `agent-memory start` there after a reboot, or distilling waits until you do; `agent-memory status` says so.

| Variable | |
|---|---|
| `AGENT_MEMORY_HOME` | Folder for the database, config, queue and models. Default `~/.agent-memory`. |
| `AGENT_MEMORY_DISABLE=1` | Hooks do nothing in this environment. |
| `AGENT_MEMORY_URL`, `AGENT_MEMORY_TOKEN` | Server and key for the hooks, instead of the config file. Both or neither. |
| `AGENT_MEMORY_OWNER_KEY` | The owner key of the server this computer uses, instead of typing it at `agent-memory login`. |
| `AGENT_MEMORY_TIMEOUT_MS` | How long a hook may take. Default 2500. |

## Better search with a local model

With `AGENT_MEMORY_RERANK=on`, or `agent-memory start --rerank on` on your own computer, the server reads the best 60 results of a search again with a small neural model before it answers. It is free, needs no key, and sends nothing anywhere.

- The first start fetches the model (69 MB, or 137 MB on a Mac with Apple silicon) from huggingface.co and its runtime (about 300 MB) from npm. The model files are checked against fixed checksums. Search works as usual until they are there, and also if they cannot be fetched; the server log says which.
- It is used when an agent or a person searches, and not for what the hooks look up before every prompt, which has to be instant.
- On a Mac with Apple silicon it runs on the graphics chip and takes a few seconds per search. Elsewhere it runs on the processor, where a search costs many seconds of processor time, so give the server four fast cores or leave it off. A search that would take longer than six seconds is answered without it.
- In a container, keep the folder in a volume, or every new container fetches it again.
- The model knows English only.

## People, backups, upgrades

People are added and removed in Agent Access. That puts what they stored here out of reach, and does not delete it. To delete all of it, take their id from Agent Access and run this in the database:

```sql
delete from users where person = 'usr_...';
```

With `and organization = 'org_...'` it is only what they kept there.

Back up Postgres as usual. Something a person erased stays in old backups until they expire, so keep them no longer than you promise.

To upgrade, start the new image. The first container to start migrates the tables and the others wait. An older image refuses to run on newer tables, so copy the database first if you may want to go back:

- **Postgres:** stop the containers and run `pg_dump -Fc "$AGENT_MEMORY_DATABASE_URL" > before.dump`. To go back, make an empty database on the same server, run `pg_restore -d <its address> before.dump`, and start the older image with that address.
- **Embedded:** run `agent-memory stop` and `cp -R ~/.agent-memory/data ~/.agent-memory/data-before`. To go back, stop it again, put that folder in the place of `data`, and start the older version.

What was saved after the copy is not in it.

A person can move between any two servers: export in the settings of the dashboard, and put the file back there on the other. With an owner key, `agent-memory export memory.jsonl` and `agent-memory import memory.jsonl` do the same. Everything arrives as it was: dates, trust, history, links from facts to their turns, and the list of what was erased. What a muted connection wrote stays behind. Because trust is restored too, import only a file you exported yourself. Connections do not move; connect your agents again.
