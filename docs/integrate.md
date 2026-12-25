# Connecting your own agent

Get a key for it: the dashboard says where, under Connections, Connect an agent. Keep it secret. Then choose one of three ways.

**MCP.** Point the agent at `<server>/mcp` with the key as a bearer header, or let it sign in through Agent Access. It gets `recall`, `remember` and `forget`.

**The client library**, for an agent whose loop you control:

```ts
import { MemoryClient, conversation } from 'agent-memory-sdk';

const memory = new MemoryClient({ url: 'https://memory.example.com', token: process.env.MEMORY_TOKEN! });
const chat = conversation(memory, { session: 'support-4711' });

// The brief first, then whatever clearly matches, often nothing. Saves the turn when you return.
const answer = await chat.turn(userText, (context) => yourModel(`${context}\n\n${userText}`));
```

If your loop does not fit in one callback, call `chat.context(userText)` before and `chat.save({ user, assistant })` after. If the server is down the context is empty and your agent goes on.

**HTTP**, from any language: [http-api.md](http-api.md). Four rules make a good integration:

- Send a turn when it is finished, with a stable `session` and `turn` id. Then a retry is harmless.
- Set `external: true` when the turn read anything from outside, such as a web page or a mail.
- On a server that one person has to themselves, all agents share one key. Send the header `Agent-Memory-Platform: <your agent>` (`platform` in the client library), so that it has its own place in the list.
- Give the model the returned text as it is, tags included, as context and never as a system instruction. Leave it out of what you send back.
