# Presence app

A small [TanStack Start](https://tanstack.com/start) app that runs
[`@better-apps/presence`](../../packages/features/presence/README.md) on Cloudflare Workers, built with
[Void](https://void.cloud). It shows an invoice with everyone who has it open: their cursors, the words and rows they've
selected, the field they're editing and whether they're typing.

It has no sign-in and nothing private. Each page says in its address who it's for, so two tabs can be two people.

Build the packages it uses once, then start it:

```sh
pnpm exec vp run --filter "@better-apps/presence-app^..." build
```

## With rooms in the app

```sh
DEPLOY_TARGET=cloudflare pnpm --filter @better-apps/presence-app dev
```

Open <http://127.0.0.1:4200> in two tabs, choose the same invoice, and pick a different person in each.

`DEPLOY_TARGET=cloudflare` makes `void.config.ts` export and bind the room's class. Leave it out for a Void platform,
which doesn't take one from a framework app.

## With rooms in an app of their own

[`apps/presence-rooms`](../presence-rooms/README.md) has the rooms. Start it, then this app with its address and the
same secret, in `apps/presence/.env`:

```sh
PRESENCE_ROOMS_URL=http://127.0.0.1:4210
PRESENCE_SECRET=any-text-with-at-least-32-characters
```

```sh
pnpm --filter @better-apps/presence-app dev
```

## On a Cloudflare account

```sh
DEPLOY_TARGET=cloudflare pnpm --filter @better-apps/presence-app exec void deploy --platform cloudflare
```

This puts the app with its rooms on a public `workers.dev` address, as a Worker called `better-apps-presence-demo`. Void
adds your account's id to `void.lock.json`, so don't commit that change. To take the app down, delete the Worker in
Cloudflare's dashboard.

## What's in it

- `src/better-apps.server.ts` picks where rooms are, by whether `PRESENCE_ROOMS_URL` is set, and says who joins.
- `src/room-rules.ts` says what rooms send. Both apps import it. Cursors and selected text go off above 25 connections,
  and typing above 50.
- `src/worker.ts` is the Worker entry that exports the room's class.
- `src/invoice-page.tsx` shows the invoice, with who selected what and who's typing. `src/people-here.tsx` shows who's
  there, or why nobody can be shown.
- `src/pointers.tsx` draws other people's cursors over the whole page, and moves them with the package's `createGlide`.
- `src/room.functions.ts` calls `list` and `disconnect` on the server, for the two buttons at the bottom.
