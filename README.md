# Better Apps

App features with their own tables, actions and events, such as comments and mentions, for any framework and auth
provider. Features are added to an app the way plugins are added to Better Auth: enable them, generate their tables, and
call their actions.

## Packages

Folders under `packages/` say what each package is for.

| Folder                                  | Packages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | What they do                                                                                                                                                                                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`core`](packages/core)                 | [`better-apps`](packages/core/better-apps/README.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Runs features: their tables, actions, events and subjects, and the slots adapters fill                                                                                                                                                                               |
| [`features`](packages/features)         | [`@better-apps/comments`](packages/features/comments/README.md), [`@better-apps/mentions`](packages/features/mentions/README.md), [`@better-apps/anchors`](packages/features/anchors/README.md), [`@better-apps/reactions`](packages/features/reactions/README.md), [`@better-apps/short-links`](packages/features/short-links/README.md), [`@better-apps/domains`](packages/features/domains/README.md), [`@better-apps/attachments`](packages/features/attachments/README.md), [`@better-apps/approval-workflows`](packages/features/approval-workflows/README.md), [`@better-apps/scheduling`](packages/features/scheduling/README.md), [`@better-apps/presence`](packages/features/presence/README.md) | Add something to an app, with their own tables and actions. An app enables as many as it wants                                                                                                                                                                       |
| [`adapters`](packages/adapters)         | [`@better-apps/identity-better-auth`](packages/adapters/identity-better-auth/README.md), [`@better-apps/identity-clerk`](packages/adapters/identity-clerk/README.md), [`@better-apps/identity-workos`](packages/adapters/identity-workos/README.md), [`@better-apps/database-drizzle`](packages/adapters/database-drizzle/README.md), [`@better-apps/hostnames-cloudflare`](packages/adapters/hostnames-cloudflare/README.md), [`@better-apps/storage-r2`](packages/adapters/storage-r2/README.md), [`@better-apps/presence-cloudflare`](packages/adapters/presence-cloudflare/README.md)                                                                                                                  | Fill one slot each, named first: who is signed in (`identity-`), where tables live (`database-`), what serves customers' domains (`hostnames-`), where attachments' files live (`storage-`) and what keeps presence's rooms (`presence-`). An app picks one per slot |
| [`integrations`](packages/integrations) | [`@better-apps/react`](packages/integrations/react/README.md), [`@better-apps/tanstack-start`](packages/integrations/tanstack-start/README.md), [`@better-apps/uploadcn`](packages/integrations/uploadcn/README.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Connect Better Apps to a UI or server framework, or a feature to a UI library                                                                                                                                                                                        |
| [`tooling`](packages/tooling)           | [`@better-apps/cli`](packages/tooling/cli/README.md), [`@better-apps/testing`](packages/tooling/testing/README.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Generate the schema for the features an app enables, and test features against in-memory SQLite                                                                                                                                                                      |

## Demos

Each app in [`demos`](demos) runs the features that fit it:

- [Example](demos/example/README.md): approvals, comments, files and short links on invoices, with TanStack Start,
  Better Auth and SQLite.
- [Collaborative editor](demos/collab-editor/README.md): a letter several people write together, with presence, on
  Cloudflare Workers.
- [Better Booking](demos/booking/README.md): one-on-one meetings and classes that guests book on an organization's own
  domain, with scheduling, short links and attachments, on Cloudflare Workers.

## Website

[`apps/website`](apps/website/README.md) is [betterapps.io](https://betterapps.io), with a page for each feature. It's
made of static pages, built with [Astro](https://astro.build), on Cloudflare Workers.

## Working in this repo

Use Node 24+ and pnpm 12. Run `pnpm install`, then `pnpm dev` to start the example app. See
[CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

MIT
