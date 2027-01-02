# Presence spec

`@better-apps/presence` shows people who else has a record open, and what they're doing there: where their cursor is,
what text they've selected, whether they're typing, and whatever else the app wants to share, such as the row they
picked. The app decides who joins a record's live room and exactly what the room sends. Nothing about anyone is saved in
the app's database.

**Status (2026-12-23):** built, and run in both setups on Cloudflare's local runtime. The setup with rooms in the app
itself also ran on a Cloudflare account. The one with a rooms app hasn't been deployed yet.
[What's been checked](#whats-been-checked) lists what that leaves open.

The feature's id is `presence`, so it's `presence(...)` in the configuration and `client.presence` in the browser.

## In one example

The app says which records have presence, who joins, what the room sends, and the shape of the app's own data about each
person:

```ts
// src/presence.ts
import { presence, type PresenceSubjects } from "@better-apps/presence"
import { cloudflarePresence } from "@better-apps/presence-cloudflare"
import { z } from "zod"

export const presenceSubjects = {
  invoice: {
    // The team joins without a rule. Clients who open a shared link join when the link says so.
    canJoinWhenShared: ({ share }) => share.metadata?.canSeeTeam === true,
    // Cursors are the busiest thing a room sends, so they go off above 35 connections and come back at 30. `current` is
    // what's on now, and the gap stops them flickering.
    sends: ({ connections, current }) => ({
      textSelections: true,
      typing: true,
      cursors: connections <= (current.cursors ? 35 : 30)
    }),
    metadata: z.object({ selectedRows: z.array(z.string()), activeField: z.string().nullable() })
  }
} satisfies PresenceSubjects

export const livePresence = presence({ adapter: cloudflarePresence(), subjects: presenceSubjects })
```

A page shows who's there and says which field is being edited:

```tsx
import type { AppPresenceTypes } from "@better-apps/presence/client"
import { usePresence } from "@better-apps/presence/react"
import type { app } from "./app"

type PresenceTypes = AppPresenceTypes<typeof app>

const nothingPicked = { selectedRows: [], activeField: null }

function InvoiceHeader({ invoiceId }: { invoiceId: string }) {
  const record = { subjectType: "invoice", subjectId: invoiceId } as const
  const { others, update } = usePresence<PresenceTypes["invoice"]>(record, { metadata: nothingPicked })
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

## What a room sends

`sends` says what a record type's rooms send. Anything that shows what someone is doing is off until the app turns it
on:

| Key              | What others get                                                                                                 | Hook                | By default                |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------- |
| None, always on  | That someone is here, once however many tabs: a random id and whether they're a user, a named person or a guest | `usePresence`       | On                        |
| `names`          | Their names                                                                                                     | `usePresence`       | On                        |
| `images`         | Their pictures                                                                                                  | `usePresence`       | On                        |
| `status`         | `present` or `away`                                                                                             | `usePresence`       | On                        |
| `metadata`       | The app's own values, all of them or only the keys it lists                                                     | `usePresence`       | On, when there's a schema |
| `userIds`        | Users' ids, to match people to comments or assignees                                                            | `usePresence`       | Off                       |
| `typing`         | Who's typing, and where                                                                                         | `useTyping`         | Off                       |
| `cursors`        | Where each person's mouse is                                                                                    | `useCursors`        | Off                       |
| `textSelections` | Which words each person has selected                                                                            | `useTextSelections` | Off                       |

- It's an object, or a function of facts about the room,
  `{ subjectType, subjectId, orgId, connections, people, current }`, that returns one. `current` is what the room sends
  now. Keys it leaves out keep their default. The function runs in the room, so it can't be async or use the app's
  database. The room asks again when the number of connections changes, at most once every five seconds.
- The first row is always on because there's no list of people without it. With `names` off, everyone else's `name` is
  `null`.
- `metadata` takes `true`, `false` or a list of the top-level keys to send, such as
  `metadata: connections <= 30 ? true : ["activeField"]`. They're the keys that come out of the schema, which may differ
  from what the page gave it. So the page sends the room its whole value whenever any of it changes, and others get only
  the keys on the list, when those change.
- **The room applies it, not the page.** Pages are told what's on and don't send what's off. If one does anyway, the
  room drops it.
- When the function throws, or answers with something that isn't settings, the room sends only the first row and logs
  the error.
- When something is turned off, it disappears from everyone's page, and its hook returns nothing until it's back on.
  When something comes back on, each page sends its current value again. While `metadata` is off, `update` still changes
  this tab's own value.
- `usePresence` returns `sends`, what's on now, so a page can say that cursors are off in a crowded room.
- Cursors, selected text and typing are also only sent from pages that use their hooks.

### Who may see it

Everyone in a room gets the same things. **What's turned on is meant to be seen, so let in only people who may see all
of it**, with the rules in [Who joins](#who-joins). With `textSelections` on, for example, everyone in the room can
learn what others select anywhere in the record.

### Built in or custom

Presence builds in what takes work to do well on any page: following a mouse, finding the same words on another screen,
noticing that someone stopped typing. Everything else about a person is a custom value, because only the app knows what
it means. Selected rows and the field being edited are custom values, and so is a "busy" status someone picks.

### Status

Status holds only what the browser can tell:

- `present`: someone has a tab on the record that's visible, and they've used it lately.
- `away`: they haven't, or every tab they have on the record is hidden. By default that's five minutes without input, or
  as soon as the tabs are hidden. The app changes both with [`awayAfter`](#settings).

People who leave aren't in the list, so there's no `offline`. A status people choose, such as "busy" or "do not
disturb", is a custom value.

### Custom values

`metadata` is the app's own data about each person in the room. Presence checks it against the record type's schema,
shares it and never acts on it, as with `metadata` on links and comment threads.

- It's `null` until the page first shares some. `usePresence(record, { metadata })` shares it on joining.
- `update(changes)` replaces the top-level keys it's given and keeps the rest. While it's `null`, `update` starts from
  an empty object, so a schema with required keys needs starting `metadata`.
- The room checks the whole value. One that doesn't fit the schema changes nothing, and reaches the hook's `error`.
- The schema describes an object, and its checks can't be async.
- It can be up to 4 KB as JSON.
- Pages left open during a deploy still send the old shape, so a changed schema should accept both for a while.
- A person writes only their own, and the browser sends it, so treat it as what they say about themselves. Never decide
  what someone may do from it.
- Each tab has its own. A value about the person, such as "busy", should be kept by the app and passed as `metadata` in
  every tab.

## Who joins

Joining asks the app's own rules, the same ones every feature uses. The app's server works out who's asking from the
browser's request, with [`getVisitor`](../../../core/better-apps/README.md#visitors), and the identity adapter gives a
user's name and picture. The browser never says who it is. There are two ways in:

1. **By the app's own rules.** Signed-in users who can see the record without anything being shared with them join. An
   app that wants fewer of them adds `canJoin({ actor, subjectType, subjectId })`, which is asked only about them.
2. **By something shared**, such as a [link](../../short-links/README.md#access-through-a-link). Nobody joins this way
   unless the app adds `canJoinWhenShared({ share, actor, subjectType, subjectId })`. It's asked once for each thing
   shared with them on the record, when the first way doesn't already let them in, and one yes is enough. `actor` is
   `null` for someone who isn't signed in, and this is the only way they ever join.

So a link shares the record, and the app says which links also let people into its room. In the
[example](#in-one-example), it stores `canSeeTeam` in a link's `metadata`, and `canJoinWhenShared` reads it.
`canJoin: () => true` never lets in someone who only has a link. Comments split `canComment` and `canCommentWhenShared`
the same way.

**On a public record, the first way needs a `canJoin`.** A record is public when its `publicRead` lets signed-out
visitors see it. Its `canView` may then pass every signed-in user of the app, so without a `canJoin` that checks the
`actor`, none of them join.

| Visitor        | In the room as                                                                                |
| -------------- | --------------------------------------------------------------------------------------------- |
| A user         | Type `user`, with their name and picture, whether or not they're in the record's organization |
| A named person | Type `external`, with the name on their share                                                 |
| A guest        | Type `guest`, with an empty name, the same one in each tab                                    |
| Someone else   | Refused, since nothing tells one visitor to a public page from another                        |

- **Each person's `id` is random.** The room makes it when they join, uses it in all their tabs, and makes a new one if
  they leave and come back. It says nothing about who they are, and differs on every record. A user's own id is sent
  only with `userIds` on, and the email address a link was made for never is. A picture's address is sent as the
  identity provider gives it, and it may contain the person's id or a hash of their email address, so turn `images` off
  where that matters.
- **Someone who signed in anonymously**, as some identity providers allow, joins as type `user` with whatever name the
  provider gives. Nobody checked who they are, so they count as a guest toward the [limits](#limits). `canJoin` can
  check `actor.anonymous` to keep them out.
- **One person is in the list once**, however many tabs they have. They're `present` when any tab is. Their cursor,
  selection and `metadata` come from the tab with the latest input or focus, and from the next most recent one when that
  tab closes.
- A room belongs to one record in one organization, so ids that repeat across organizations never share a room.
- **Losing access ends it.** A connection lasts 15 minutes, or the app's own [`accessTtl`](#settings), counted from when
  access was checked. The page asks to join again halfway through, which checks access again, and nobody sees a gap.
  Past its time, a connection is ignored and leaves `others` and `list`, even before the room closes it. To end one
  sooner, such as when a link is turned off, call [`disconnect`](#on-the-server).

## Settings

Each record type can set these beside its rules and `sends`:

| Option           | What it sets                                                             | By default                 |
| ---------------- | ------------------------------------------------------------------------ | -------------------------- |
| `awayAfter`      | How many seconds without input, or with every tab hidden, make them away | `{ idle: 300, hidden: 0 }` |
| `accessTtl`      | How many seconds a connection lasts after access was checked             | `900`, which is 15 minutes |
| `maxConnections` | How many connections a room holds, one for each tab                      | `100`                      |
| `maxRate`        | The most messages a second one page sends, and a room's pages together   | `{ page: 60, room: 500 }`  |

```ts
invoice: {
  // Reading a long invoice takes a while, and so does looking something up in another tab.
  awayAfter: { idle: 900, hidden: 60 },
  // Someone who loses access is out within three minutes.
  accessTtl: 180,
  maxConnections: 40
}
```

- **`awayAfter`**: `idle` is from 30 seconds to a day, and `hidden` from 0 to a day. `false` for either one means it
  never makes someone away, and one that's left out keeps its default. Browsers slow down hidden tabs, so `hidden` can
  be up to a minute late. A phone may stop a hidden tab altogether, and then the person
  [leaves the room](#how-a-room-works) after about two minutes, whatever this says.
- **`accessTtl`**: from 180 seconds to a day. It's the longest someone stays after the app's rules stop letting them in,
  unless the app calls `disconnect`. Each tab asks the app's server again halfway through, so a shorter one means more
  requests. Anything under three minutes could run out while a hidden tab is slowed down.
- **`maxConnections`**: from 2 to 200. A full room refuses the next connection. Guests can fill half of it, so a room
  meant mostly for guests needs twice the number. In a room that holds more, each page sends less often and gets more:
  with 100 people all moving their mouse, about 140 KB a second. Turn busy things off with [`sends`](#what-a-room-sends)
  as it fills.
- **`maxRate`**: how live a room feels, against what it costs. A page sends everything that changed in one message, at
  most `page` times a second, from 1 to 120. When that would come to more than `room` for all of them, from 10 to 1000,
  they share `room` evenly. By default that's 60 a second each up to 8 connections, 20 at 25 and 5 at 100. A lower rate
  makes cursors trail further behind, and [`createGlide`](#usecursors) keeps them smooth down to about five a second.
  Below one every four seconds, [typing](#usetyping) comes and goes. With `{ page: 20 }`, a small room costs a third as
  much and its cursors trail about 0.05 seconds more. Either one left out keeps its default.

The room uses `awayAfter`, `maxConnections` and `maxRate`, as it does `sends` and `metadata`. The app's server uses
`accessTtl`, as it does `canJoin` and `canJoinWhenShared`.

## Hooks

`@better-apps/presence/react` has four hooks and no UI. They share one connection for each record, which opens with the
first hook on the page and closes with the last. `record` is `{ subjectType, subjectId }`. Each hook takes the record
type's own types as its type argument, as in the [example](#in-one-example), so `person.metadata` has the schema's
shape.

| Hook                             | Returns                                                  | Use it for                                   |
| -------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| `usePresence(record, options?)`  | `me`, `others`, `update`, `sends`, `connection`, `error` | Avatars, status and custom values            |
| `useCursors(record, ref)`        | `{ person, x, y, at, since }` for each cursor            | Drawing other people's cursors               |
| `useTextSelections(record, ref)` | `{ person, text, rects, anchor }` for each selection     | Highlighting or quoting what others selected |
| `useTyping(record, where?)`      | `people`, `onInput`, `stop`                              | "Sam is typing" beside a field               |

There are no before hooks and no events, since presence saves nothing.

### `usePresence`

- `me` and each of `others` have `id`, `type` (`user`, `external` or `guest`), `name`, `image`, `status`, `metadata` and
  `userId`. Anything the room doesn't send is `null`.
- A guest's `name` is empty, and a user's is `null` when the identity provider has none, so the interface chooses the
  label from `type`. The examples below use this one:

  ```ts
  import type { Person } from "@better-apps/presence/client"

  const labelOf = (person: Person) => person.name || (person.type === "guest" ? "A guest" : "Someone")
  ```

- `me` is `null` until the room answers, and again when joining is refused. `me.metadata` and `update` are this tab's
  own value.
- `sends` is `null` until the room answers.
- `connection` is `connecting`, `open`, `reconnecting` or `refused`. While it reconnects, others' cursors, selections
  and typing go at once, and `others` empties after 30 seconds. So a brief drop doesn't empty the page, and a long one
  doesn't show people who have left.
- `error` holds the last error, with a code from the [table below](#when-someone-cant-join), or `INVALID_INPUT` for
  `metadata` that doesn't fit, which leaves `connection` as it was. It clears when the page joins or an `update` is
  accepted.
- On the server, and until the room answers, `others` is empty.

### Direct cursor delivery

`directCursors` is off by default. Enable it on a subject with `sends.cursors` to allow two signed-in, non-anonymous
users with one present tab each to exchange cursor positions directly. The room checks both connections and sends each
one a new pairing key. It relays one data-only WebRTC offer and one answer, only to the paired tab. It stores the
pairing across sleeps and discards the descriptions. New sockets require a new pairing.

Direct connections can disclose network addresses to the other participant. The optional `stunUrls` list takes up to
four STUN addresses. Those services see the browser's network address during setup. An empty list uses local candidates.
Networks that require a relay continue using managed delivery.

The room stays connected for access checks, membership, typing, selections and metadata. While the data channel is open,
`cursorTransport` is `"webrtc"`. The receiver binds every position to the paired person and ignores older sequence
numbers. During setup and when the channel fails or either person leaves, `cursorTransport` is `"managed"`. The latest
position goes back through the room if cursors are still enabled. A third tab ends the pairing. Losing room access ends
the direct connection too.

### `useCursors`

It needs `cursors` turned on.

```tsx
const pageRef = useRef<HTMLDivElement>(null)
const cursors = useCursors(record, pageRef)

return (
  <div ref={pageRef} style={{ position: "relative" }}>
    <Invoice />
    {cursors.map(({ person, x, y }) => (
      <Cursor key={person.id} name={labelOf(person)} style={{ left: x, top: y, pointerEvents: "none" }} />
    ))}
  </div>
)
```

- `ref` is the element that holds the record. Only movement inside it is shared, and `x` and `y` are pixels from its top
  left corner. It can mount later, such as once the record has loaded, or be replaced.
- A cursor is sent as a spot on the page element under it, with an [element anchor](../../anchors/README.md#kinds), so
  it lands on the same button or row on a phone and on a wide screen. Over `ref` itself, such as its padding or a gap
  between rows, it's sent as fractions of `ref`'s width and height.
- When a viewer's page doesn't have that element, their hook leaves the cursor out.
- Cursors and highlights drawn inside `ref` need `pointer-events: none`. Without it, the mouse can be over someone's
  drawn cursor instead of the page, and other people's pages don't have that element.
- The same goes for anything only some people see, such as "Selected by Ada". With `pointer-events: none`, the cursor
  follows the element around it instead, which is on everyone's page.
- To share cursors over the whole page, give `ref` to an element that fills the window, and draw them beside it.
- `at` is when the mouse was there and `since` when it started to move, in milliseconds on that person's own page's
  clock. A network delivers positions unevenly, so the time one arrives says little about when it was true.
- `createGlide(draw)`, from the same entry, plays positions back by those times and calls `draw` with a point for each
  frame. It follows a curve and adjusts its speed to the time between positions. With frequent, evenly spaced updates it
  stays close to the latest point. When updates arrive unevenly it can play up to 0.3 seconds behind to keep the cursor
  moving. The extra delay shrinks after two seconds without a late update. It never goes past where the mouse stopped,
  skips the time it rested, jumps with the page when it scrolls, and goes straight to each position for someone who
  asked for reduced motion. The [README has an example](../README.md#smooth-cursors).
- 0.3 seconds covers positions that come five times a second. When they come less often, as above 100 connections by
  default, a cursor reaches each one and waits there for the next. Waiting longer would keep it moving, but put it
  further from where the mouse is.
- A cursor goes when the mouse leaves `ref` or the person goes away. Touch has no cursor.
- Canvases that pan and zoom have no element to attach to, so they share a position in their own coordinates as a custom
  value. That makes it the busiest thing in the room, so as the room fills, leave its key out of the list that
  [`sends.metadata`](#what-a-room-sends) takes.

### `useTextSelections`

It needs `textSelections` turned on.

```tsx
const selections = useTextSelections(record, pageRef)

return selections.map(({ person, text }) => (
  <p key={person.id}>
    {labelOf(person)} selected “{text}”
  </p>
))
```

- `text` is the words they selected, and `rects` are the highlighted lines, in pixels from the top left corner of `ref`.
- `anchor` is the selection's place in the record, as the `{ kind, value }` that comments' `createThread` takes, for
  starting a comment on those words. The app adds the `text` kind to `comments({ anchors })` to allow it.
- It uses the [`text` anchor kind](../../anchors/README.md#kinds): the element that holds the selection, which can be
  `ref` itself, where the selection starts and ends, and a hash of the words.
- Each viewer's hook reads the words from its own page, and uses the hash to check they're the same ones. When they
  aren't, such as after an edit, it leaves the selection out. Words that CSS hides are left out of `text` and `rects`,
  so a phone that hides some of them still shows the rest.
- An app that needs the words on its server, such as to ask an AI agent about them, sends them itself.
- Text selected inside inputs, text areas and rich text editors isn't shared. When a selection runs on into one, only
  the words around it are. An editor with its own collaboration support already shows it.

### `useTyping`

It needs `typing` turned on.

```tsx
const { people, onInput, stop } = useTyping(record, thread.id)

return (
  <form onSubmit={stop}>
    <textarea onInput={onInput} />
    {people.length > 0 && <p>{people.map(labelOf).join(", ")} typing…</p>}
  </form>
)
```

- `where` is a name the app picks for the place, such as a comment thread's id, so typing in one thread doesn't show in
  another. Without it, typing is on the record as a whole. Everyone in the room gets it, so don't use the id of
  something only some of them may know about.
- Each viewer's page clears it four seconds after the last key it heard of. It also goes on `stop()` and when the person
  leaves. What they type is never sent.
- When a page can send less than one message every four seconds, it comes and goes while someone is still typing. That
  takes a low [`maxRate`](#settings) in a full room, such as `{ room: 10 }` above 40 connections.

### Several hooks on one page

- Starting `metadata` counts only while this tab's value is `null`. Change it later with `update`.
- A value stays until `update` changes it or the last hook for the record goes, even when the component that set it
  goes. Joining again keeps it.
- Cursors and selections each take one `ref` for each record.
- `stop` clears typing for its own `where`, in this tab.

### When someone can't join

`connection` is `refused`, `others` is empty, and `error` has one of these codes:

| Code              | Why                                                 | What the page does                           |
| ----------------- | --------------------------------------------------- | -------------------------------------------- |
| `UNAUTHENTICATED` | They're signed out, and signing in may let them in  | Stops until the record or the person changes |
| `NOT_FOUND`       | They're signed in and can't see the record          | Stops until the record or the person changes |
| `FORBIDDEN`       | They can see the record, but no rule lets them join | Stops until the record or the person changes |
| `INVALID_INPUT`   | The record type isn't set up for presence           | Stops until the record or the person changes |
| `LIMIT_EXCEEDED`  | The room is full, or the guests' half of it is      | Asks again about once a minute               |
| `RATE_LIMITED`    | They asked to join too often                        | Asks again, waiting longer each time         |
| `REPLACED`        | A newer tab of theirs took this one's place         | Joins again when someone uses this tab       |

Only network and server failures are `reconnecting`: the page tries again, waiting longer each time, and shares its
state again when it's back. Presence is never needed to use the page.

### Without React

`createPresenceClient(client)` from `@better-apps/presence/client` holds the same connections and stores, for other
frameworks. `record({ subjectType, subjectId })` gives one record's room: `open()` joins and returns a function that
leaves, `store`, `cursors`, `selections` and `typing` are stores with `subscribe` and `getSnapshot`, and `start`,
`update`, `shareCursor`, `shareSelection`, `type` and `stopTyping` share this tab's own state.

Call the client's `reset()` when someone signs in or out without a page load, as with the other features' clients. It
closes the connections, empties the store and joins again as whoever is signed in now.

## On the server

Both are server only:

- `app.api.presence.list({ subjectType, subjectId, orgId? })` returns who's in a room: each person as `usePresence`
  gives them, with `userId` always filled in for users. Use it to skip an email to someone whose `status` is `present`.
  People who are `away` are in the list too, and aren't looking.
- `app.api.presence.disconnect({ subjectType, subjectId, orgId?, userId? })` closes a room's connections, or one user's.
  It cancels tickets nobody has used yet, and refuses anyone whose access was checked before it. Pages then ask to join
  again, so only people the app's rules still allow come back. Call it after the change is saved.

`disconnect` works on one record. After removing someone from an organization, call it for each record they may have
open, or rely on `accessTtl`, which ends the rest. Short links' `link.updated`, `link.removed`, `link.expired` and
`subject.removed` [events](../../short-links/README.md#events) name the record to pass, when the link has one.
`person.removed` and `owner.removed` don't.

`orgId` is the organization whose room to use, the record's current one by default. After moving or deleting a record,
pass the one it had.

## How a room works

- **Joining:** the page calls `client.presence.connect({ subjectType, subjectId, tab })`, which is
  `POST /api/apps/presence/subjects/:subjectType/:subjectId/tickets`. `tab` names the browser tab, so its next
  connection takes the place of its last. The app's server checks the rules above, then tells the room who's coming,
  when it began checking, and how long their connection lasts from then. The room answers with a ticket that works once,
  within a minute, and the page opens a WebSocket to the room with it. The ticket goes in the WebSocket's subprotocol,
  which keeps it out of logged addresses.
- **Tickets** are kept in the room's own storage until they're used or a minute passes, since a room with nobody
  connected can sleep and lose what's in memory. The room also keeps each `disconnect` for a few minutes, for everyone
  or for one user. It refuses anyone whose check began before it, or began more than a minute ago. The app's server and
  the room may be on different machines, so a check that seems to begin within a second after it is refused too.
  `connect` then checks again, up to three times a second apart. The room clears its storage when nobody is connected
  and both have run out.
- **The room's address** is a feature [route](../../../core/better-apps/README.md#routes),
  `GET /api/apps/presence/rooms/:room`, or the rooms app's own. An app with another `basePath` says so with
  `presence({ path })`, as with attachments. `connect` returns the whole address with the ticket, so pages and apps on
  another origin find the room too. It uses the origin of the request it answers, or `presence({ baseUrl })` when that
  isn't the public one. With a rooms app, it's that app's address.
- `:room` is the room's Durable Object id. Cloudflare
  [refuses an id it didn't make](https://developers.cloudflare.com/durable-objects/api/namespace/#idfromstring) for this
  class, so a made-up address is turned away before it wakes a room.
- An action carries the page's cookies or bearer token as every other one does, so every way of signing in works. A
  WebSocket without a ticket is refused, so another site can't open one with a visitor's cookies.
- A person who joins gets everyone's latest state in one message, then changes as they happen.
- **The page keeps the time.** When it joins, the room tells it what's on, `awayAfter` and when its connection ends.
  Only the page can see input and hidden tabs, so it reports `present` or `away`, and asks to join again at half the
  lifetime.
- The room keeps each person's latest state with their connection and drops it when they leave. There's no table, no
  history and no "last seen".
- Before the room closes a connection, it says why in a last message, since some browsers never report a close from the
  other side.
- **Leaving without saying so:** the page sends a small ping about every 30 seconds, which Cloudflare answers without
  waking the room. While anyone is connected, the room wakes about once a minute to drop connections whose last ping is
  over two minutes old, such as from a laptop that sleeps, and to close those past their `accessTtl`.
- **Coming back:** a tab or a computer that slept often never hears that its connection closed, and what the page sends
  on it is lost. So when someone shows the tab again, or uses a page that hasn't heard from the room for longer than a
  ping takes, the page checks the connection and joins again if no answer comes within three seconds. A page that's
  waiting to try again does so at once when it's shown, and within ten seconds while someone uses it. A request to join
  that gets no answer is given up after 15 seconds.
- **After a deploy**, a quiet room keeps its connections and wakes on the new code. A busy one restarts
  [within about five minutes](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/),
  and its pages reconnect after a random wait, so they don't all arrive at once. A room closes a connection whose saved
  state it can't read, and that page joins again and shares its state.

### Limits

| What                            | Limit                                                                                                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connections in a room           | [`maxConnections`](#settings). Guests and anonymous users can fill half, since one browser can pose as many                                                                      |
| Connections for one person      | 10. The next one closes the tab used longest ago, which joins again when someone uses it                                                                                         |
| Tickets nobody has used yet     | Count as connections in both rows above. A new one for the same tab replaces its unused one                                                                                      |
| Asking to join                  | 30 times a minute for each person, then `RATE_LIMITED`                                                                                                                           |
| Messages from a page            | [`maxRate`](#settings). By default 60 a second up to 8 connections, then 500 a second shared between them, so 20 each at 25 and 5 each at 100                                    |
| Messages to a page              | About 85 a second in a small room, and 20 above 27 connections. A change goes out at once unless the room just sent something. Then it goes with whatever else changes meanwhile |
| Size of a message from a page   | 10 KB                                                                                                                                                                            |
| `metadata`                      | 4 KB                                                                                                                                                                             |
| A cursor's or selection's place | 2 KB each                                                                                                                                                                        |
| Names, and typing's `where`     | 200 characters each. Longer names are cut                                                                                                                                        |
| Pictures                        | An http or https address, or a path on the app's own origin that starts with a single `/`, up to 2 KB. Otherwise `null`                                                          |

- A page sends all its changes in one message, and always the latest value.
- A connection that replaces one of the same person's, as when access is checked again, takes its place, so a full room
  never refuses someone already in it.
- The room drops what a connection sends past three times a page's current share, which by default is 180 messages a
  second up to 8 connections, 60 at 25 and 15 at 100. It always takes three at once, so a page whose share is less than
  one a second is still heard. Once the page slows down, the room asks it to send everything again, since what it
  dropped may have been the latest. It closes a connection that keeps going.
- Sizes count UTF-8 bytes, and the room saves each person's state as UTF-8 JSON, so text in any script fits.
- `maxConnections` and `maxRate` are settings. The other limits protect the room, so they're the same for every app.

## Running it

Presence needs a server that keeps connections open, so it has an adapter slot, `presence`.
`@better-apps/presence-cloudflare` fills it with a [Durable Object](https://developers.cloudflare.com/durable-objects/)
for each room, a class called `PresenceRoom`.

- Connections use Cloudflare's hibernation, so a room where nothing happens sleeps with everyone still connected.
- Cloudflare keeps up to
  [16 KB with each connection](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) while a
  room sleeps. The limits above keep a person's whole state under that.
- Cloudflare
  [bills 20 messages received as one request](https://developers.cloudflare.com/durable-objects/platform/pricing/),
  pings included, and messages sent out are free. By default, one person moving their mouse without a pause is about
  three requests a second in a small room, and the whole room is at most about 25. [`maxRate`](#settings) changes both.
  It also bills the time a room spends working, but not the time it's idle and able to sleep.
- One Durable Object takes
  [about 1,000 requests a second](https://developers.cloudflare.com/durable-objects/platform/limits/). Pages keep a room
  to the 500 messages a second of the default `maxRate` between them, or at most 1,000, and the room closes connections
  that keep going past their cap.

`localPresence()` keeps rooms in memory, for tests on Node. It can't serve a browser, because Node can't answer a
WebSocket from a route.

### With Void

Presence runs on Void's own platform and on your own Cloudflare account, both deployed with `void deploy`. The hooks,
rules and room are the same. What differs is where the room lives, because Void's platform
[doesn't take custom Durable Objects from apps built with a framework](https://void.cloud/guide/durable-state#deployment-support),
such as TanStack Start:

| The app                        | On your Cloudflare account | On a Void platform                       |
| ------------------------------ | -------------------------- | ---------------------------------------- |
| Built with TanStack Start      | In the app itself          | In a small rooms app, deployed beside it |
| Written for Void, no framework | In the app itself          | In the app itself                        |

#### In the app itself

`cloudflarePresence()` finds its rooms through a binding named `PRESENCE_ROOM`, or the one its `binding` option names.
It looks for it when a room is first used, so `better-apps generate` can still load the configuration in Node. The class
has its own entry, `@better-apps/presence-cloudflare/room`, for the same reason.

With TanStack Start on your own Cloudflare account, export the class from the app's Worker entry and bind it:

```ts
// src/worker.ts
import { presenceRoom } from "@better-apps/presence-cloudflare/room"
import handler from "@tanstack/react-start/server-entry"
import { presenceSubjects } from "./presence"

export const PresenceRoom = presenceRoom({ subjects: presenceSubjects })
export default handler
```

```ts
// void.config.ts
import { defineConfig } from "void/config"

export default defineConfig({
  cloudflare: {
    main: "./src/worker.ts",
    durable_objects: { bindings: [{ name: "PRESENCE_ROOM", class_name: "PresenceRoom" }] },
    migrations: [{ tag: "presence-v1", new_sqlite_classes: ["PresenceRoom"] }]
  }
})
```

The deploy that first adds presence to a live app may need `void deploy --platform cloudflare --atomic`. It takes
traffic [before Void checks it](https://void.cloud/integrations/cloudflare#atomic-deployments), and you can't roll back
past it. Later deploys are the usual `void deploy --platform cloudflare`.

An app written for Void exports the class from `durable-objects/` instead, as the rooms app does below, and Void adds
the binding and migration. Void names the binding after the `name` it's given there, so keep `name: "presence-room"`,
which becomes `PRESENCE_ROOM`, or set `binding` to match.

#### In a rooms app

The rooms app is written for Void and holds only the room, so it rarely changes:

```ts
// presence-rooms/durable-objects/presence-room.ts
import { presenceRoom } from "@better-apps/presence-cloudflare/room"
import { defineDurableObject } from "void/durable"
import { roomRules } from "../../src/room-rules"

export default defineDurableObject({
  name: "presence-room",
  class: presenceRoom({ subjects: roomRules })
})
```

One catch-all route hands every request to the room:

```ts
// presence-rooms/routes/[...path].ts
import { roomsHandler } from "@better-apps/presence-cloudflare/room"
import { defineHandler } from "void"
import env from "../env"

const rooms = roomsHandler({ secret: () => env.PRESENCE_SECRET })

export const GET = defineHandler((c) => rooms(c.req.raw))
export const POST = defineHandler((c) => rooms(c.req.raw))
```

`roomsHandler` finds the rooms through the `PRESENCE_ROOM` binding, or the one its `binding` option names. `env.ts`
declares the secret, and `void.config.ts` can be empty, but it has to be there:

```ts
// presence-rooms/env.ts
import { defineEnv, string } from "void/env"

export default defineEnv({ PRESENCE_SECRET: string() })
```

```ts
// presence-rooms/void.config.ts
import { defineConfig } from "void/config"

export default defineConfig({})
```

The main app uses `remotePresence` in place of `cloudflarePresence()`:

```ts
// src/presence.ts, in the main app
import { presence, type PresenceSubjects } from "@better-apps/presence"
import { remotePresence } from "@better-apps/presence-cloudflare"
import env from "../env"
import { roomRules } from "./room-rules"

export const presenceSubjects = {
  invoice: {
    ...roomRules.invoice,
    canJoinWhenShared: ({ share }) => share.metadata?.canSeeTeam === true
  }
} satisfies PresenceSubjects

export const livePresence = presence({
  adapter: remotePresence({ url: () => env.PRESENCE_ROOMS_URL, secret: () => env.PRESENCE_SECRET }),
  subjects: presenceSubjects
})
```

```ts
// void.config.ts, in the main app
import { defineConfig } from "void/config"

export default defineConfig({
  worker: { compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"] }
})
```

- **The calls:** the main app's server calls the rooms app to announce who's joining and for `list` and `disconnect`,
  always with the secret. Pages connect to the rooms app with their ticket, so it never needs the main app's cookies.
- **The flag:** a Void platform runs both apps under one domain, and Cloudflare sends a Worker's `fetch()` to its own
  domain [past other Workers](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) unless
  `global_fetch_strictly_public` is on. It affects every `fetch()` the main app makes.
- **The secret:** `secret` is at least 32 characters and is compared in constant time. Without it, the rooms app refuses
  every request, and `remotePresence` fails when a room is first used, so `better-apps generate` still loads the
  configuration. Both apps declare it in `env.ts`, and `void secret put PRESENCE_SECRET` sets it. Give each environment
  its own rooms app and secret, since records with the same ids would otherwise share a room.
- **A platform that requires sign-in:** with [Zero Trust](https://void.cloud/guide/platform/administration/zero-trust)
  on, make the rooms project public with `void project zero-trust public`. A platform administrator may have to approve
  it. The ticket and the secret are what protect it.
- **The rules:** `metadata`, `sends`, `awayAfter`, `maxConnections` and `maxRate` are the room's, so keep them in a file
  of their own, `src/room-rules.ts` here, that both apps import. `canJoin`, `canJoinWhenShared` and `accessTtl` are used
  only on the main app's server, which adds them.
- **Deploying:** deploy both when any of the room's five changes or the presence packages are upgraded, the rooms app
  first.
- **When something's wrong:** if the rooms app can't be reached, refuses the secret or doesn't know the record type,
  `connect` fails, the app's `onError` gets the reason, and pages keep trying.

#### One app that deploys to both

A Void platform stops a deploy that binds a Durable Object class of the app's own, so set those keys only for your own
account, as in Void's [Deploying to Both](https://void.cloud/reference/cloudflare-platform-support#deploying-to-both):

```ts
// void.config.ts
import { defineConfig } from "void/config"

const direct = process.env.DEPLOY_TARGET === "cloudflare"

export default defineConfig({
  worker: { compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"] },
  cloudflare: {
    main: direct ? "./src/worker.ts" : undefined,
    durable_objects: direct ? { bindings: [{ name: "PRESENCE_ROOM", class_name: "PresenceRoom" }] } : undefined,
    migrations: direct ? [{ tag: "presence-v1", new_sqlite_classes: ["PresenceRoom"] }] : undefined
  }
})
```

The adapter follows the rooms app's address, which only the platform's deploy sets:

```ts
const adapter = env.PRESENCE_ROOMS_URL
  ? remotePresence({ url: env.PRESENCE_ROOMS_URL, secret: () => env.PRESENCE_SECRET })
  : cloudflarePresence()
```

Deploy to your own account with `DEPLOY_TARGET=cloudflare void deploy --platform cloudflare`, and to the platform with
`void deploy`.

If Void's platform starts taking Durable Objects from framework apps, the rooms app can go, and only this setup changes.

### What's been checked

[`demos/better-pages`](../../../../demos/better-pages/README.md) has the rooms in the app itself. The other setup was
run with a rooms app like the one above beside it. Both were built with Void 1.18.1, and the local results are from one
machine, on the runtime Cloudflare's local tools use.

**On the local runtime:**

- A TanStack Start route and a Void catch-all route pass a WebSocket through, and `defineDurableObject` runs the room
  class unchanged.
- In both setups, people see each other, their cursors, selected text, typing and custom values in a real browser, at
  desktop and phone sizes.
- A room sleeps between pings, wakes with everyone's state, notices who left while it slept, and drops a connection that
  went silent. Its storage is empty about a minute after the last person leaves.
- `list` and `disconnect` work, tickets work once, and made-up addresses are refused.
- `vite dev` runs the rooms, and `better-apps generate` loads the configuration in Node.

**A room of each size, for 8 seconds, with everyone moving their mouse at the default `maxRate`:**

| Connections | Messages a second from each | One processor core | 95% of messages arrive within |
| ----------- | --------------------------- | ------------------ | ----------------------------- |
| 8           | 60                          | 21%                | 64 ms                         |
| 25          | 20                          | 14%                | 50 ms                         |
| 50          | 10                          | 18%                | 67 ms                         |
| 100         | 5                           | 34%                | 71 ms                         |
| 200         | 2.5                         | 54%                | 78 ms                         |

Other programs kept every core of that machine busy, so an idle one does better. No connection was closed. That's where
the default of 100 connections and the most of 200 come from.

**On a Cloudflare account, with rooms in the app itself (2026-12-23):**

- `demos/better-pages`, before it had pages to write in, deployed with `void deploy --platform cloudflare`, with no
  database and no secrets.
- Two people in two tabs of a real browser saw each other, a cursor, selected text and a selected row. Typing wasn't
  tried there.
- Tickets worked once, made-up addresses were refused, and a guest whose link doesn't let them join stayed out.
- A room left quiet for 25 seconds noticed who left.
- With 80 connections all sending custom values for 8 seconds, half of the updates arrived within 123 ms and 95% within
  199 ms, the network included. No connection was closed.
- A second deploy kept the class. The two people who were connected stayed connected while it went live.
- `list` answered, and after `disconnect` both people were back within 3 seconds.

**Still open, since only a real deploy can show that:**

- a room on a Cloudflare account holds 100 connections or more. The demo's people and guests fill 80 at most.
- a small room keeps up with 60 messages a second from each page there, and cursors stay smooth over a real network.
  That deploy was before both.
- a Void platform runs it as the local runtime does, a full room included.
- the main app's server reaches a rooms app on the same platform, with the platform's outbound policy off and on. If it
  doesn't, Void's [`callApp()`](https://void.cloud/guide/calling-another-app) reaches another app without its public
  address.
- pages and the main app's server reach a rooms app that was made public on a platform that requires sign-in.
- adding the class to an app that's already live works.

## Left out

**For later**, once an app needs it:

- Telling someone the page they have open is out of date
- Showing a drag or resize as it happens
- Quick signals, such as a ping or a burst of emoji
- Presenting, and following someone's view
- AI agents in the room as participants
- Sending different things to different people in the same room

**Not presence:**

- "Last seen" and "viewed by" need a table, so they're a feature of their own.
- Locking a field while someone edits it is the app's rule. The app can write one from a custom value, and its server
  still has to handle two people saving at once.
- Editing the same text together needs a way to merge changes, which presence doesn't have.
