# Presence rooms app

The rooms of [Better Pages](../collab-editor/README.md) in a [Void](https://void.cloud) app of their own, for platforms
that don't run Durable Objects from a framework app. It has a class in `durable-objects/` and a route in `routes/` for
each kind of room:

- `presence-room.ts` shows who's in a space and who has a page open. Its route hands over every request that no other
  route takes. What the room sends is in the main app's `src/roomRules.ts`.
- `page-room.ts` keeps a page's text. The class is the main app's, in `src/text`. That app's server gets a tab in with
  the secret, and the tab connects with the ticket it's given.

Put a secret of at least 32 characters in `demos/presence-rooms/.env`:

```sh
PRESENCE_SECRET=any-text-with-at-least-32-characters
```

Build the packages it uses once, then start it at <http://127.0.0.1:4210>:

```sh
pnpm exec vp run --filter "@better-apps/presence-rooms^..." build
pnpm --filter @better-apps/presence-rooms dev
```

[Better Pages' README](../collab-editor/README.md#with-rooms-in-an-app-of-their-own) says how to connect it.

## Tests

`pnpm --filter @better-apps/presence-rooms test` builds the app, then tests it.

- [`tests/app.test.ts`](tests/app.test.ts) runs the build in Cloudflare's own runtime, and connects to it with the code
  that Better Pages uses: its text editor's connection and its presence.
- [`tests/routes.test.ts`](tests/routes.test.ts) calls the routes in Node, where coverage can see them, with that app's
  rooms.

`test:coverage` also fails under 90% of the app's statements, branches, functions or lines. CI runs it.
