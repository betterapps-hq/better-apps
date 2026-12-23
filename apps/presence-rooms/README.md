# Presence rooms app

The rooms of the [presence app](../presence/README.md) in a [Void](https://void.cloud) app of their own, for platforms
that don't run Durable Objects from a framework app. It holds only the room's class, in `durable-objects/`, and one
route that hands every request to it. What rooms send is in the presence app's `src/room-rules.ts`.

Put a secret of at least 32 characters in `apps/presence-rooms/.env`:

```sh
PRESENCE_SECRET=any-text-with-at-least-32-characters
```

Build the packages it uses once, then start it at <http://127.0.0.1:4210>:

```sh
pnpm exec vp run --filter "@better-apps/presence-rooms^..." build
pnpm --filter @better-apps/presence-rooms dev
```

The presence app's README says how to connect it.
