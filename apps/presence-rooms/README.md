# Presence rooms app

The rooms of the [collaborative editor](../../demos/collab-editor/README.md) in a [Void](https://void.cloud) app of
their own, for platforms that don't run Durable Objects from a framework app. It has a class in `durable-objects/` and a
route in `routes/` for each kind of room:

- `presence-room.ts` shows who has a letter open. Its route hands over every request that no other route takes. What the
  room sends is in the editor's `src/room-rules.ts`.
- `letter-room.ts` keeps a letter's text. The class is the editor's, in `src/text`. The main app's server gets a page in
  with the secret, and the page connects with the ticket it's given.

Put a secret of at least 32 characters in `apps/presence-rooms/.env`:

```sh
PRESENCE_SECRET=any-text-with-at-least-32-characters
```

Build the packages it uses once, then start it at <http://127.0.0.1:4210>:

```sh
pnpm exec vp run --filter "@better-apps/presence-rooms^..." build
pnpm --filter @better-apps/presence-rooms dev
```

The editor's README says how to connect it.
