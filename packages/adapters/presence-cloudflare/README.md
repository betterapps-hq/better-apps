# @better-apps/presence-cloudflare

The [Durable Objects](https://developers.cloudflare.com/durable-objects/) adapter for
[`@better-apps/presence`](../../features/presence/README.md). Each record's room is one Durable Object, which sleeps
while nothing happens with everyone still connected.

## In the app itself

Use this when the app deploys to a Cloudflare account. `cloudflarePresence()` finds the rooms through a binding:

```ts
import { presence } from "@better-apps/presence"
import { cloudflarePresence } from "@better-apps/presence-cloudflare"

presence({ adapter: cloudflarePresence(), subjects: presenceSubjects })
```

The app exports the class from its Worker entry, and binds it as `PRESENCE_ROOM` with a migration that has it in
`new_sqlite_classes`:

```ts
import { presenceRoom } from "@better-apps/presence-cloudflare/room"

export const PresenceRoom = presenceRoom({ subjects: presenceSubjects })
```

`presenceRoom` takes the same `subjects` as `presence`, and uses their `metadata`, `sends`, `awayAfter`,
`maxConnections` and `maxRate`. `cloudflarePresence({ binding })` names another binding.

## In an app of its own

Use this when the app deploys to a platform that doesn't run its Durable Objects, such as a TanStack Start app on a
[Void](https://void.cloud) platform. A small app beside it has the rooms, exports the class the same way, and answers
every request with `roomsHandler`:

```ts
import { roomsHandler } from "@better-apps/presence-cloudflare/room"

const rooms = roomsHandler({ secret: () => env.PRESENCE_SECRET })
```

The main app uses `remotePresence` in place of `cloudflarePresence()`:

```ts
import { remotePresence } from "@better-apps/presence-cloudflare"

remotePresence({ url: () => env.PRESENCE_ROOMS_URL, secret: () => env.PRESENCE_SECRET })
```

- `secret` is the same in both apps, with at least 32 characters. Without one, the rooms app refuses every request.
- The rooms app's address is public, since pages connect to it. Their tickets and the main app's secret protect it.
- Turn on the `global_fetch_strictly_public` compatibility flag in the main app when both run under one domain.
- Give each environment its own rooms app and secret. Records with the same ids would otherwise share a room.
- Deploy the rooms app first, then the main app, whenever the room's settings change or these packages are upgraded.

The presence spec has both setups [step by step with Void](../../features/presence/docs/spec.md#with-void), one app that
deploys to either, and [what's been checked](../../features/presence/docs/spec.md#whats-been-checked) so far.
[`demos/collab-editor`](../../../demos/collab-editor/README.md) runs them.

## When something's wrong

When a room can't be used, `connect` fails, the app's `onError` gets the reason, and pages keep trying. The messages say
what to fix:

- no Durable Object binding with that name
- a rooms app that can't be reached, doesn't answer within 10 seconds, or answers with a redirect to a sign-in
- a secret that's missing, too short or different in the two apps
- a record type the rooms app isn't set up for

## Entry points

`@better-apps/presence-cloudflare` has the two adapters and loads in Node, so tools such as `better-apps generate` can
read the app's configuration. `@better-apps/presence-cloudflare/room` has `presenceRoom` and `roomsHandler`, which load
only in a Worker.
