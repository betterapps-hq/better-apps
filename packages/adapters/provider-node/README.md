# Shared Node deployment runtime

The Azure and AWS providers share the HTTP server, background jobs, PostgreSQL adapters, migration checks, DNS resolver
and room state. Use [Azure](../provider-azure/README.md) or [AWS](../provider-aws/README.md) in app configs.

The provider starts `infra/package.mjs` in a separate process. The builder copies reviewed SQL files and the compiled
application into a fresh Docker context. For a TanStack Start site, the build mode is the provider name in lowercase.
The server entry must expose `application()` and `fetch()`. The container runs one command per task, selected from
`serve`, `migrate`, `events` and `sweep`. Only the migration task receives the database administrator credentials.
