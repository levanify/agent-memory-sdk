# HTTP API

JSON in, JSON out. Types are in [`src/types.ts`](../src/types.ts). Send `Authorization: Bearer <token>`.
Errors are `{ "error": { "code": "invalid|unauthorized|forbidden|not_found|conflict|internal", "message": "..." } }`.

**Agent** tokens belong to one platform connection: they write to one space and read the spaces they were granted.
**Owner** tokens belong to the user in person (dashboard, CLI). Only an owner can erase, export, import or manage connections.

| Method and path | Who | Body or query | Returns |
|---|---|---|---|
| `GET /healthz` | anyone | | `{ ok: true, version }` |
| `POST /v1/events` | agent, owner | `{ events: EventInput[] }` (up to 100) | `IngestResult` |
| `GET /v1/brief` | both | `project`, `budget`, `session` | `BriefResult` |
| `POST /v1/recall` | both | `RecallQuery` | `RecallResult` |
| `GET /v1/items/:id` | both | | `{ type: 'fact', fact, sources: EventRecord[] }` or `{ type: 'event', event, before: EventRecord[], after: EventRecord[] }` |
| `POST /v1/facts` | both | `FactInput` | `{ fact: Fact }` |
| `GET /v1/facts` | both | `status`, `kind`, `space`, `project`, `q`, `limit` (100), `offset` | `{ facts: Fact[], total }` |
| `POST /v1/facts/:id/archive` | both | | `{ fact }`, hidden. An agent gets `forbidden` for a fact the user confirmed |
| `PATCH /v1/facts/:id` | owner | `{ text?, kind?, project?, status?: 'active' \| 'archived' }` | `{ fact }`. New text makes a new fact that replaces the old one; either way trust becomes `confirmed`. `project: null` clears the project. `status: 'active'` confirms, restores or settles a dispute in its favour |
| `DELETE /v1/facts/:id` | owner | `sources=true` also erases the turns it came from | `ErasureReceipt` |
| `GET /v1/sessions` | both | `platform`, `space`, `limit` (50), `offset` | `{ sessions: SessionSummary[], total }` |
| `GET /v1/sessions/events` | both | `platform`, `session`, `limit` (200), `offset` | `{ events: EventRecord[] }`, oldest first |
| `DELETE /v1/sessions` | owner | `platform`, `session` | `ErasureReceipt` |
| `DELETE /v1/events/:id` | owner | | `ErasureReceipt` |
| `GET /v1/clients` | owner | | `{ clients: Client[] }` |
| `POST /v1/clients` | owner | `ClientInput` | `{ client, token }`. The token is shown once |
| `PATCH /v1/clients/:id` | owner | `{ name?, writeSpace?, readSpaces?, muted?: boolean }` | `{ client }` |
| `DELETE /v1/clients/:id` | owner | | `{ client }`, revoked; what it wrote stays |
| `GET /v1/stats` | owner | | `Stats` |
| `POST /v1/consolidate` | owner | | `{ events, facts }`: distil pending turns now |
| `GET /v1/export` | owner | `format=jsonl\|markdown` | a file. Its JSON lines, except the first, can be sent back as `records` to `/v1/import`, in order, up to 500 at a time. They are put back as they were, trust included |
| `POST /v1/import` | owner | `{ platform, space?, events?: EventInput[], facts?: FactInput[], records? }` | `IngestResult & { facts: number }`. `events` and `facts` are stored with `agent` trust at most. What the user erased stays erased and is counted in `erased` |

`ErasureReceipt` is `{ events: number, facts: number, requeued: number, readBy: string[] }`: what was removed, how many
surviving turns will be distilled again, and which connections (by id) may already have read it.

`/v1/recall` returns up to `budget` tokens (4,000). An item's `around` holds what else the user said in that conversation. In `auto` mode there is none.

Connections made for MCP (`channel: 'mcp'`) can save facts but not send events. A user's requests run four at a time; when
more than sixty wait, the server answers 429, and a body over 8 MB gets 413.

## Dashboard sign-in

`POST /v1/login` with `{ key }` sets an HttpOnly, SameSite=Strict cookie that acts as an owner token. `POST /v1/logout` clears it.
`GET /v1/me` returns `{ name, role, channel, clientId }`, with any kind of token. Requests that use the cookie and change something must come from the same origin.

## MCP and OAuth

`POST /mcp` is a streamable HTTP MCP server with the tools `recall`, `remember` and `forget`. It accepts a connection's token,
or an OAuth 2.1 access token. A client without one gets a 401 that points to `/.well-known/oauth-protected-resource`, and from
there it can register itself, send the user to sign in and choose spaces, and refresh its token. Access tokens work only here,
not under `/v1`.
