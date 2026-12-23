# Contributing

Fixes, platform adapters and importers are welcome. For anything larger, open an issue first: staying small is a goal.

- `pnpm test` runs everything on an embedded Postgres. With `TEST_DATABASE_URL=postgres://...` it runs on a server, where it is faster; the user needs to be allowed to create databases.
- A bug fix comes with a test that fails without it.
- A change to search comes with numbers from [evals](evals/README.md), before and after.
- A new platform goes in `src/adapters/hosts`, with a link to the vendor's documentation and recorded payloads in `tests/adapters`. Say what you have seen running and what you have only read.
- Commits read `type(scope): subject`.
- Sign off your commits (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/). There is no other agreement to sign.
