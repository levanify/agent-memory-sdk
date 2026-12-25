# For coding agents

Read [docs/architecture.md](docs/architecture.md) first. Staying small is a goal: no new dependency, layer or option without a present need.

Run `pnpm run check` before you finish: types, lint and all tests. One file: `pnpm vitest run tests/http.test.ts`. Lint errors about imports are the architecture; do what they say instead of silencing them.

## Never

- Let a hook print, throw or wait. `src/adapters/hook.ts` runs before every prompt of someone's agent.
- Change a released entry of `MIGRATIONS` in `src/core/schema.ts`. Databases have run it. Add a new one at the end, and its hash to `tests/database.test.ts`.
- Decide trust from what a text says. It comes from the channel.
- Compare people, organizations or roles by hand. `mayOpen()` in `src/core/whose.ts` decides whose memory somebody gets, and Agent Access answers it.
- Act for somebody in the background without asking again who they are. `DistillWorker` shows how.
- Read `events` or `facts` for a connection without `visible()`, or show them without `Memory.shown()`. Add the new way of reading to `READS` in `tests/promises.test.ts`, which checks both.
- Run `connect`, `start`, `import` or `evals/answers.ts` against the real home folder while testing. Set `HOME` and `AGENT_MEMORY_HOME` to a temporary one.

## To add

- **A platform with hooks:** `src/adapters/hosts/<id>.ts`, then `HOST_IDS` in `hosts/types.ts` and `hosts/index.ts`. The compiler and tests lead you to the rest: `tests/adapters/payloads.ts`, `EXISTING` in `connect.test.ts` and `PLATFORMS` in `web/js/logic.js`. Nothing reminds you of the table in the README. Link the vendor's documentation, and say what you have seen running and what you have only read.
- **An importer:** `src/importers/<name>.ts` and `index.ts`, where the most specific one comes first, and a case in the `detectImporter` test. Count what you leave out with `skip()`.
- **A setting:** `settingsFromEnv` in `src/server/main.ts` and `docs/self-hosting.md`; a test compares the two. Add it to `SETTINGS` in `src/cli/local.ts` unless it is a secret or only for servers, or a restart loses it.
- **A route:** the input shape in `src/types.ts`, then `src/server/http.ts`, `MemoryClient`, `docs/http-api.md`, and a call in the client test of `tests/http.test.ts`.
- **A change to search:** numbers from [evals](evals/README.md) before and after. `tests/search-quality.test.ts` only catches accidents.

A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
