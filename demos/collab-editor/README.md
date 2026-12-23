# Collaborative editor

A letter that several people write together, with [`@better-apps/presence`](../../packages/features/presence/README.md)
showing who's there. Everyone has a color for their caret, what they've selected, their mouse cursor and their newest
words, which dry to the letter's own color. It's a [TanStack Start](https://tanstack.com/start) app on Cloudflare
Workers, built with [Void](https://void.cloud). The editor is [TipTap](https://tiptap.dev), and [Yjs](https://yjs.dev)
merges what people write.

It has no sign-in and nothing private. Each page says in its address who it's for, so two windows can be two people.

Build the packages it uses once:

```sh
pnpm exec vp run --filter "@better-apps/collab-editor-demo^..." build
```

## With rooms in the app

```sh
DEPLOY_TARGET=cloudflare pnpm --filter @better-apps/collab-editor-demo dev
```

Open <http://127.0.0.1:4200> in two windows and choose the same letter as a different person in each.

`DEPLOY_TARGET=cloudflare` makes `void.config.ts` export and bind the rooms' two classes: one shows who's there, and one
keeps the letter's text. Leave it out for a Void platform, which doesn't take them from a framework app. It also changes
`void.lock.json`, so leave that file out of commits.

## With rooms in an app of their own

[`apps/presence-rooms`](../../apps/presence-rooms/README.md) has both kinds of room. Start it, then this app with its
address and the same secret, in `demos/collab-editor/.env`:

```sh
PRESENCE_ROOMS_URL=http://127.0.0.1:4210
PRESENCE_SECRET=any-text-with-at-least-32-characters
```

```sh
pnpm --filter @better-apps/collab-editor-demo dev
```

## On a Cloudflare account

```sh
DEPLOY_TARGET=cloudflare pnpm --filter @better-apps/collab-editor-demo exec void deploy --platform cloudflare
```

This puts the app with its rooms on a public `workers.dev` address, as a Worker called `better-apps-collab-editor-demo`.
Void adds your account's id to `void.lock.json`, so don't commit that change. To take the app down, delete the Worker in
Cloudflare's dashboard. The letters' text hasn't run on an account yet, only locally.

## How it works

A page has two connections to a letter, and each has one job.

**Presence** says who's there: names, away, typing, mouse cursors, carets and selections. Yjs has a way to share these
too, called awareness, and it stays empty here. Presence already knows who may join, who left and who's away, and a
second list could disagree with it.

Carets and selections travel as the app's own values in presence. Each end is a Yjs relative position, which names the
letter it's beside and not a number of letters from the start, so it stays there while others write above it. The app
places it in its own copy of the text, and `createGlide` moves it like a mouse cursor.

**The text** goes through a room of its own, a Durable Object that keeps it in its SQLite database:

- The app's `texts` feature lets a page in by the same rules as presence, so whoever writes can be seen. It returns a
  ticket that works once, within a minute. The room closes each connection after 15 minutes, and the page asks again.
- "Saved" means the room has confirmed it. A change made without a connection is sent later, even if whoever wrote it
  has left the letter for another page of the app. Until then, the browser asks before closing the tab.
- A connection can die without the page hearing of it. A page checks every 10 seconds, after it writes, and when someone
  comes back to it. Without an answer in 3 seconds it connects again.

## What's in it

- `src/better-apps.server.ts` picks where rooms are, by whether `PRESENCE_ROOMS_URL` is set, and says who joins.
- `src/room-rules.ts` says what presence sends. Both apps import it. Mouse cursors go off above 25 connections, and
  typing above 50.
- `src/text` has the text's connection: the feature that lets pages in, the room and the page's side. Only
  `letter-room.ts` and `text-link.ts` know it goes through
  [`y-partyserver`](https://www.npmjs.com/package/y-partyserver).
- `src/editor` has the editor, its menus and toolbars, and where things are on the page.
- `src/people` draws everyone else: avatars, carets, selections and mouse cursors.
- `src/letter` puts these together into the letter's page.
- `src/worker.ts` is the Worker entry that exports the rooms' classes.
- `designs/Editor.pen` is the design, as a Pencil file.
