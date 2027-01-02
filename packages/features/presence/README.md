# @better-apps/presence

For [AWS deployments](../../adapters/provider-aws/README.md#presence), the client recognizes an AppSync Events ticket
and opens a private subscription for the connection. The app checks access and handles incoming messages. Browser
clients need no AWS SDK.

Who else has a record open, such as an invoice, and what they're doing there: whether they're present or away, their
cursors, the text they've selected, whether they're typing, and any values the app wants to share, such as the row they
picked. The app says who joins a record's room and exactly what the room sends. Nothing is saved in the app's database.

Rooms need a server that keeps connections open, which an adapter provides, such as
[`@better-apps/presence-cloudflare`](../../adapters/presence-cloudflare/README.md). The [spec](docs/spec.md) explains
the design: who joins and why, how a room works, and its limits.

## Usage

```ts
import { presence } from "@better-apps/presence"
import { cloudflarePresence } from "@better-apps/presence-cloudflare"
import { createBetterApps } from "better-apps"
import { z } from "zod"

export const app = createBetterApps({
  database,
  identity,
  subjects: {
    invoice: {
      getOrgId: ({ subjectId }) => invoices.orgOf(subjectId),
      canView: ({ actor, subjectId }) => invoices.canRead(actor, subjectId)
    }
  },
  features: [
    presence({
      adapter: cloudflarePresence(),
      subjects: {
        invoice: {
          canJoinWhenShared: ({ share }) => share.metadata?.canSeeTeam === true,
          sends: { typing: true, cursors: true, textSelections: true },
          metadata: z.object({ selectedRows: z.array(z.string()), activeField: z.string().nullable() })
        }
      }
    })
  ]
})
```

```tsx
import type { AppPresenceTypes } from "@better-apps/presence/client"
import { usePresence } from "@better-apps/presence/react"
import type { app } from "./app"

type InvoiceTypes = AppPresenceTypes<typeof app>["invoice"]

function InvoiceHeader({ invoiceId }: { invoiceId: string }) {
  const record = { subjectType: "invoice", subjectId: invoiceId } as const
  const { others, update } = usePresence<InvoiceTypes>(record, { metadata: { selectedRows: [], activeField: null } })
  const editor = others.find((person) => person.metadata?.activeField === "due-date")
  return (
    <header>
      <Avatars people={others} />
      <DueDate
        onFocus={() => update({ activeField: "due-date" })}
        onBlur={() => update({ activeField: null })}
        editedBy={editor}
      />
    </header>
  )
}
```

`presence` takes the `adapter`, the `subjects` that have presence, and, for an app whose handler isn't at `/api/apps` or
whose public address isn't the one its requests name, `path` and `baseUrl`.

The app's client needs the address pages join at:

```ts
import { presenceHttp } from "@better-apps/presence/http"
import { createBetterAppsClient } from "better-apps/client"

const client = createBetterAppsClient<App>({ http: { presence: presenceHttp } })
```

## Hooks

`@better-apps/presence/react` has these hooks and no interface of its own. They share one connection for each record,
which opens with the first hook on the page and closes with the last. `record` is `{ subjectType, subjectId }`.

| Hook                             | Returns                                                  | Use it for                                   |
| -------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| `usePresence(record, options?)`  | `me`, `others`, `update`, `sends`, `connection`, `error` | Avatars, status and the app's own values     |
| `useCursors(record, ref)`        | `{ person, x, y, at, since }` for each cursor            | Drawing other people's cursors               |
| `useTextSelections(record, ref)` | `{ person, text, rects, anchor }` for each selection     | Highlighting or quoting what others selected |
| `useTyping(record, where?)`      | `people`, `onInput`, `stop`                              | "Sam is typing" beside a field               |
| `usePresenceClient()`            | The presence client, with `record` and `reset`           | Joining again after someone signs in or out  |

- **`usePresence`** gives each person's `id`, `type` (`user`, `external` or `guest`), `name`, `image`, `status`
  (`present` or `away`), `metadata` and `userId`. Whatever the room doesn't send is `null`. `options.metadata` holds
  this tab's starting values, and `update(changes)` replaces the top-level keys it's given. `connection` is
  `connecting`, `open`, `reconnecting` or `refused`, and `error` has the reason, with a code from the
  [spec's table](docs/spec.md#when-someone-cant-join).
- **`useCursors`** shares this person's mouse inside `ref`, the element that holds the record, and returns other
  people's in pixels from its top left corner. The element can mount later, such as once the record has loaded. A cursor
  follows the page element under it, so it lands on the same button or row on a phone and on a wide screen. Give
  `pointer-events: none` to anything drawn inside `ref`, and to anything only some people see, such as "Selected by
  Ada". Draw each one with [`createGlide`](#smooth-cursors).
- **`useTextSelections`** shares what this person selects inside `ref`. `rects` are the lines to highlight, in the same
  pixels, and `anchor` is the `{ kind, value }` that comments' `createThread` takes, for starting a comment on those
  words. A selection is left out on a page that doesn't have the same words, or shows none of them.
- **`useTyping`** takes the name of a place, such as a thread's id, so typing in one doesn't show in another. Put
  `onInput` on the field, and call `stop` when it's sent. What people type is never sent.

### Direct cursors

Set `directCursors` on a subject to let two people send cursor positions over WebRTC. Enable `sends.cursors` too.

```ts
const page = {
  sends: { cursors: true },
  directCursors: { stunUrls: ["stun:stun.cloudflare.com:3478"] }
}
```

This is opt-in. The two browsers can learn each other's network addresses. Only enable it for trusted collaborators. Use
`directCursors: {}` for local candidates only. The room checks membership and carries the offer and answer.
`usePresence(record).cursorTransport` reports `"managed"` during negotiation and fallback, or `"webrtc"` while
connected. See [direct cursor delivery](docs/spec.md#direct-cursor-delivery) for eligibility and fallback.

### Smooth cursors

Positions come a few at a time, and networks deliver them unevenly. `createGlide(draw)` plays them back as the mouse
moved, a moment behind, and calls `draw` for each frame:

```tsx
import { createGlide, type Cursor, type Glide } from "@better-apps/presence/react"

function Pointer({ person, x, y, at, since }: Cursor) {
  const element = useRef<HTMLDivElement>(null)
  const glide = useRef<Glide>(null)
  useLayoutEffect(() => {
    glide.current ??= createGlide((point) => {
      element.current?.style.setProperty("transform", `translate(${point.x}px, ${point.y}px)`)
    })
    glide.current.to({ x, y, at, since })
  }, [x, y, at, since])
  useEffect(() => () => glide.current?.stop(), [])
  return (
    <div ref={element} className="pointer">
      {person.name}
    </div>
  )
}
```

Moving the element itself, and not React's state, keeps 60 frames a second cheap. It trails by about a tenth of a second
in a small room, and by up to 0.3 seconds when positions arrive late or seldom. With fewer than five positions a second,
which by default means above 100 connections, it trails further and starts to stop at each one. For someone who asked
for reduced motion, the cursor goes straight to each position.
[The demo](../../../demos/better-pages/src/people/useGlide.ts) moves arrows, carets and the ends of selections this way.

`useCursors`, `useTextSelections` and `useTyping` return nothing, and share nothing, until the app turns them on with
`sends`. Each hook has more detail and an example in the [spec](docs/spec.md#hooks).

Without React, `createPresenceClient(client)` from `@better-apps/presence/client` has the same rooms as
[stores](docs/spec.md#without-react).

## What a room sends

`sends` is an object, or a function of facts about the room that returns one. Keys left out keep their default.

| Key              | What others get                                             | By default                |
| ---------------- | ----------------------------------------------------------- | ------------------------- |
| `names`          | Their names                                                 | On                        |
| `images`         | Their pictures                                              | On                        |
| `status`         | `present` or `away`                                         | On                        |
| `metadata`       | The app's own values, all of them or only the keys it lists | On, when there's a schema |
| `userIds`        | Users' ids, to match people to comments or assignees        | Off                       |
| `typing`         | Who's typing, and where                                     | Off                       |
| `cursors`        | Where each person's mouse is                                | Off                       |
| `textSelections` | Which words each person has selected                        | Off                       |

That someone is there, under a random id, is always sent. Everyone in a room gets the same things, so let in only people
who may see everything it sends.

```ts
// Cursors are the busiest thing a room sends, so they go off above 35 connections and come back at 30.
sends: ({ connections, current }) => ({
  typing: true,
  cursors: connections <= (current.cursors ? 35 : 30)
})
```

The room applies `sends`, whatever a page does. It asks the function again when the number of connections changes, at
most once every five seconds. The function runs in the room, so it can't be async or use the app's database.

## Who joins

- **Signed-in users who can see the record** without anything being shared with them. `canJoin({ actor, ... })` narrows
  that. On a public record nobody joins this way until the app adds one, since any signed-in user can see it.
- **Someone a record was shared with**, such as through a link, only when `canJoinWhenShared({ share, actor, ... })`
  says so. This is the only way someone who isn't signed in joins.

Access is checked again while someone stays, and a connection never outlasts its check by more than `accessTtl`.

## Settings

Each subject type can also set:

| Option           | What it sets                                                             | By default                 |
| ---------------- | ------------------------------------------------------------------------ | -------------------------- |
| `metadata`       | The schema of the app's own values, an object of up to 4 KB as JSON      | None, so there are none    |
| `awayAfter`      | How many seconds without input, or with every tab hidden, make them away | `{ idle: 300, hidden: 0 }` |
| `accessTtl`      | How many seconds a connection lasts after access was checked             | `900`                      |
| `maxConnections` | How many connections a room holds, one for each tab, from 2 to 200       | `100`                      |
| `maxRate`        | The most messages a second one page sends, and a room's pages together   | `{ page: 60, room: 500 }`  |

Guests can fill half of a room, since one browser can pose as many.

`maxRate` is how live a room feels, against what it costs. A page sends everything that changed in one message, at most
`page` times a second. Once the room is too full for that, its pages share `room` evenly: by default, 60 a second each
up to 8 connections, 20 at 25 and 5 at 100. `page` is from 1 to 120, and `room` from 10 to 1000.

A lower rate makes cursors trail further behind, and below five messages a second from each page they
[no longer move smoothly](#smooth-cursors). Typing shows for four seconds at a time, so with less than one message every
four seconds from each page, it comes and goes while someone is still typing. Turn off what a room is too full for with
[`sends`](#what-a-room-sends).

## On the server

- `app.api.presence.list({ subjectType, subjectId, orgId? })` returns who's in a room, with `userId` filled in for
  users. Use it to skip an email to someone whose `status` is `present`.
- `app.api.presence.disconnect({ subjectType, subjectId, orgId?, userId? })` closes a room's connections, or one user's.
  Pages ask to join again, so only people the app's rules still allow come back. Call it after saving a change that
  takes someone's access away, such as turning off a link.

Both are server only. Pages join with `client.presence.connect`, at
`POST /api/apps/presence/subjects/:subjectType/:subjectId/tickets`, and the hooks call it.

There are no tables, before hooks or events, since nothing is saved.

## In tests

`localPresence()` keeps rooms in memory on Node, for the app's own tests:

```ts
const live = localPresence()
const { app } = createTestApp({ features: [presence({ adapter: live, subjects })], subjects: appSubjects, users })
const page = createPresenceClient(client, { WebSocket: live.WebSocket })
```

It can't serve a browser, because Node can't answer a WebSocket from a route.

## Entry points

| Import                         | What's in it                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `@better-apps/presence`        | `presence`, `localPresence`, `PresenceError`, `limits` and the options' types |
| `@better-apps/presence/client` | `createPresenceClient` and `AppPresenceTypes`                                 |
| `@better-apps/presence/http`   | The address pages join at, for the app's client                               |
| `@better-apps/presence/react`  | The hooks, and everything in `/client`                                        |
| `@better-apps/presence/room`   | The room itself, for adapters                                                 |
