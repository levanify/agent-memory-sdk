# HTTP API

JSON in, JSON out. Types are in [`src/types.ts`](../src/types.ts). Send `Authorization: Bearer <key>`.
Errors are `{ "error": { "code": "invalid|unauthorized|forbidden|not_found|conflict|internal", "message": "..." } }`.

An **agent** has a key or token from Agent Access, or on a server that one person has to themselves the one key for agents. It
writes to one space and reads the spaces it was granted, in the memory of where it was allowed: an organization, or the
person alone. It needs the scope `read` for what reads and `write` for what changes something.
With the one key for agents, `Agent-Memory-Platform: codex` says which agent it is.

The **owner** is the person themselves, signed in with the cookie of the dashboard. Only they can erase, export, import or
manage connections. Every route takes `organization=<id>` from them, for the memory they have there; without it, it is the
one that is only theirs. An organization they are not in is `not_found`. Agents cannot choose, and the parameter does nothing.

| Method and path | Who | Body or query | Returns |
|---|---|---|---|
| `GET /healthz` | anyone | | `{ ok: true, version }` |
| `POST /v1/events` | agent, owner | `{ events: EventInput[] }` (up to 100) | `IngestResult` |
| `GET /v1/brief` | both | `project`, `budget`, `session` | `BriefResult` |
| `POST /v1/recall` | both | `RecallQuery` | `RecallResult` |
| `GET /v1/items/:id` | both | | `{ type: 'fact', fact, sources: EventRecord[] }` or `{ type: 'event', event, before: EventRecord[], after: EventRecord[] }` |
| `POST /v1/facts` | both | `FactInput` | `{ fact: Fact }`. An agent that may not read gets back only what it sent, and cannot use `replaces` |
| `GET /v1/facts` | both | `status`, `kind`, `space`, `project`, `q`, `limit` (100), `offset` | `{ facts: Fact[], total }` |
| `POST /v1/facts/:id/archive` | both | | `{ fact }`, hidden. An agent must be allowed to read, and gets `forbidden` for a fact the user confirmed |
| `PATCH /v1/facts/:id` | owner | `{ text?, kind?, project?, status?: 'active' \| 'archived' }` | `{ fact }`. New text makes a new fact that replaces the old one; either way trust becomes `confirmed`. `project: null` clears the project. `status: 'active'` confirms, restores or settles a dispute in its favour |
| `DELETE /v1/facts/:id` | owner | `sources=true` also erases the turns it came from | `ErasureReceipt` |
| `GET /v1/sessions` | both | `platform`, `space`, `limit` (50), `offset` | `{ sessions: SessionSummary[], total }` |
| `GET /v1/sessions/events` | both | `platform`, `session`, `limit` (200), `offset` | `{ events: EventRecord[] }`, oldest first |
| `DELETE /v1/sessions` | owner | `platform`, `session` | `ErasureReceipt` |
| `DELETE /v1/events/:id` | owner | | `ErasureReceipt` |
| `GET /v1/clients` | owner | | `{ clients: Client[] }` |
| `PATCH /v1/clients/:id` | owner | `{ name?, writeSpace?, readSpaces?, muted?: boolean }` | `{ client }` |
| `GET /v1/me` | both | | `Me`: who is calling, where, and what they may do |
| `GET /v1/connecting` | owner | | `{ address, page, key }`: the MCP address, and the page where a key is made or access is taken away. On a server that one person has to themselves there is no page, and `key` is the one for agents |
| `GET /v1/stats` | owner | | `Stats` |
| `POST /v1/consolidate` | owner | | `{ events, facts }`: distil pending turns now |
| `GET /v1/export` | owner | `format=jsonl\|markdown` | a file. Its JSON lines, except the first, can be sent back as `records` to `/v1/import`, in order, up to 500 at a time. They are put back as they were, trust included |
| `POST /v1/import` | owner | `{ platform, space?, events?: EventInput[], facts?: FactInput[], records? }` | `IngestResult & { facts: number }`. `events` and `facts` are stored with `agent` trust at most. What the user erased stays erased and is counted in `erased`, like a fact that was forgotten, or replaced since |

`ErasureReceipt` is `{ events: number, facts: number, requeued: number, readBy: string[] }`: what was removed, how many
surviving turns will be distilled again, and which connections (by id) may already have read it.

`/v1/recall` returns up to `budget` tokens (4,000). An item's `around` holds what else the user said in that conversation. In `auto` mode there is none.

Only the holder of a key can send events. An app that signed in can save facts. A user's requests run four at a time; when
more than sixty wait, the server answers 429, and a body over 8 MB gets 413. While Agent Access cannot be reached, the
answer is 502.

## Signing in

`/access/*` belongs to `@agent-access/client`: `GET /access/signin?return=<path>` signs a person in and brings them back, and
`POST /access/signout` ends it. Requests that use the cookie and change something must come from the same origin.
On a server with an owner key, `signIn({ url, ownerKey })` from the client library does it without a browser.

## MCP

`POST /mcp` is a streamable HTTP MCP server with the tools `recall`, `remember` and `forget`. An agent that may only read is
offered `recall` alone, and one that may only write `remember` alone. It accepts the same keys, and the tokens of apps that sign in. A client without one gets a 401 that
points to `/.well-known/oauth-protected-resource/mcp`, and from there to Agent Access, where it registers itself and the
person allows it.

`recall` names the page of the Memory panel in `_meta.ui.resourceUri`, for apps that show MCP Apps. The result of every tool says in
`structuredContent` that it is `personal`, with ids and no words of the memory, and in `_meta.kit.writable` whether this connection may
change something.

## What Agent Access is told

Everything an agent does in an organization is reported, over MCP and over this API alike: what it did, how that ended and how long
it took. It never says on which record. What reads (`/v1/brief`, `/v1/recall`, `/v1/items`, and the lists of facts and sessions) counts
as `recall`, saving a fact as `remember`, and archiving one as `forget`.

`POST /v1/events` is not reported: hooks send every turn of a conversation there, and no agent decides to. Neither is `GET /v1/me`,
which reads nothing of a memory, nor a try of an agent at what only the owner may do, which is always `forbidden`.
