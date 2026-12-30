# Contributing

Fixes, platform adapters and importers are welcome. For anything larger, open an issue first: staying small is a goal.

- `pnpm run check` runs the shared rules, the linter, the type checker and all tests, one of them in Chrome. `pnpm test` runs only the tests, on an embedded Postgres. With `TEST_DATABASE_URL=postgres://...` it runs on a server, where it is faster; the user needs to be allowed to create databases.
- A bug fix comes with a test that fails without it.
- A change to search comes with numbers from [evals](evals/README.md), before and after.
- [AGENTS.md](AGENTS.md) lists which files a new platform, importer, setting or route touches. It is written for coding agents and works for people too.
- A new platform goes in `src/adapters/hosts`, with a link to the vendor's documentation and recorded payloads in `tests/adapters`. Say what you have seen running and what you have only read.
- Commits read `type(scope): subject`.
- Sign off your commits (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/). There is no other agreement to sign.
