# Running a server

A server is needed when several people use it, or when chat apps such as ChatGPT should reach your memory: they call from the vendor's cloud, so the address must be public and https.

You run one container and one Postgres 16 or later with the [`vector`](https://github.com/pgvector/pgvector) extension. The container keeps no state, so run as many as you like. It creates and upgrades its own tables.

## With Docker

```bash
git clone https://github.com/levanify/agent-memory-sdk && cd agent-memory-sdk
```

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env && docker compose up -d
```

```bash
docker compose exec server agent-memory user add "Your name"
```

The last command prints the owner key once. Put a proxy with TLS in front (Caddy, nginx, a cloud load balancer) and set `AGENT_MEMORY_ORIGIN` in `.env` to the public address. Then, on each computer:

```bash
agent-memory login https://memory.example.com
```

```bash
agent-memory connect claude-code
```

Someone who should not hold the owner key on a computer can create a connection in the dashboard and run `agent-memory connect codex --url https://memory.example.com` there. It asks for that connection's key.

## On a cloud

| | Container | Postgres | `vector` |
|---|---|---|---|
| AWS | ECS Fargate or App Runner | RDS or Aurora PostgreSQL | available |
| Azure | Container Apps | Database for PostgreSQL, Flexible Server | add `VECTOR` to the server parameter `azure.extensions` first |
| Google Cloud | Cloud Run, with CPU always allocated and at least one instance | Cloud SQL for PostgreSQL | available |

The background work runs inside the container, so do not let it scale to zero. The database user must be able to create a role and the extension, which the provider's admin user can. It does not need to be a superuser. Add `?sslmode=verify-full` to the database address where your provider supports it. Health check: `GET /healthz`.

We tested the container with Compose, and the database as an ordinary admin role. We have not run it on each of these clouds.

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
| `AGENT_MEMORY_DB_POOL` | Database connections per container. Default 10. |
| `AGENT_MEMORY_ADDRESS_HEADER` | Header in which your proxy gives the caller's address, for rate limits. The last address in it is used, so your proxy must add it itself. |

### On your own computer

`agent-memory start` keeps its options and the settings above that are not secret, so the server comes back the same when an agent restarts it after a reboot. It takes none of them from the app a hook runs in, and it never writes down an API key. If your key is only set in a terminal, run `agent-memory start` there after a reboot, or distilling waits until you do; `agent-memory status` says so.

| Variable | |
|---|---|
| `AGENT_MEMORY_HOME` | Folder for the database, config, queue and models. Default `~/.agent-memory`. |
| `AGENT_MEMORY_DISABLE=1` | Hooks do nothing in this environment. |
| `AGENT_MEMORY_URL`, `AGENT_MEMORY_TOKEN` | Server and key for the hooks, instead of the config file. Both or neither. |
| `AGENT_MEMORY_OWNER_KEY` | The key for `agent-memory login`, instead of typing it. |
| `AGENT_MEMORY_TIMEOUT_MS` | How long a hook may take. Default 2500. |

## Better search with a local model

With `AGENT_MEMORY_RERANK=on`, or `agent-memory start --rerank on` on your own computer, the server reads the best 60 results of a search again with a small neural model before it answers. It is free, needs no key, and sends nothing anywhere.

- The first start fetches the model (69 MB, or 137 MB on a Mac with Apple silicon) from huggingface.co and its runtime (about 300 MB) from npm. The model files are checked against fixed checksums. Search works as usual until they are there, and also if they cannot be fetched; the server log says which.
- It is used when an agent or a person searches, and not for what the hooks look up before every prompt, which has to be instant.
- On a Mac with Apple silicon it runs on the graphics chip and takes a few seconds per search. Elsewhere it runs on the processor, where a search costs many seconds of processor time, so give the server four fast cores or leave it off. A search that would take longer than six seconds is answered without it.
- In a container, keep the folder in a volume, or every new container fetches it again.
- The model knows English only.

## Company sign-in

By default people sign in with their owner key. With any OpenID Connect provider they can use their company account instead. Register the redirect address `<origin>/authorize/callback`.

| Variable | |
|---|---|
| `AGENT_MEMORY_OIDC_ISSUER`, `AGENT_MEMORY_OIDC_CLIENT_ID`, `AGENT_MEMORY_OIDC_CLIENT_SECRET` | From your provider. |
| `AGENT_MEMORY_OIDC_DOMAINS` | Only these email domains may sign in, separated by commas. |
| `AGENT_MEMORY_OIDC_TRUST_EMAIL=1` | For providers that never mark addresses as verified, such as Entra ID. Use it only if your administrators assign the addresses. |
| `AGENT_MEMORY_OIDC_LABEL` | Text on the button. |
| `AGENT_MEMORY_OPEN_REGISTRATION=1` | Create an account at the first sign-in. Needs the domains above, or `AGENT_MEMORY_OIDC_ANYONE=1` to let in everyone the provider knows, which for Google is the whole world. |

This sign-in is for connecting chat apps. The dashboard and the command line still use the owner key in this version.

## People, backups, upgrades

`agent-memory user list`, `user new-key <id>` and `user remove <id> --yes` run inside the container. Removing a user removes everything they stored.

Back up Postgres as usual. Something a person erased stays in old backups until they expire, so keep them no longer than you promise.

To upgrade, start the new image. The first container to start migrates the tables and the others wait. An older image refuses to run on newer tables.

A person can move between any two servers with `agent-memory export memory.jsonl` and `agent-memory import memory.jsonl`. Everything arrives as it was: dates, trust, history, links from facts to their turns, and the list of what was erased. What a muted connection wrote stays behind. Because trust is restored too, import only a file you exported yourself. Connections do not move; connect your agents again.
