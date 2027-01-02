# @better-apps/reactions

Emoji reactions on any record an app owns, such as an invoice, or another feature's records, such as comments. Each
person reacts with each emoji once per record, up to a limit of emoji per person. Reactions store only the record's type
and id; the app's subject types say who can see it, so whoever can see a record sees its reactions.

## Usage

```ts
import { commentSubjectTypes, comments } from "@better-apps/comments"
import { reactions } from "@better-apps/reactions"
import { createBetterApps } from "better-apps"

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
    comments(commentOptions),
    reactions({
      subjects: {
        invoice: {
          canReact: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId),
          canModerate: ({ actor }) => actor.roles.includes("admin")
        },
        [commentSubjectTypes.comment]: { maxPerUser: 1 }
      },
      emojis: ["👍", "🎉", "❤️", "👀"]
    })
  ]
})
```

- `subjects` lists the subject types that can have reactions. The app or a feature must declare each one. `canReact`
  says who can add reactions; everyone who can see the record, by default. Anyone who can see it can take back their
  own. `canModerate` says who can remove anyone's; nobody, by default.
- `emojis` lists the only reactions allowed, in the order to show them. Entries that aren't emoji, such as `:shipit:`,
  are for apps that draw their own. It can be a function of the record's organization, `({ subjectType, orgId })`, for
  each workspace's own emoji. Its list is reused for a minute per organization, until server code calls
  `forgetEmojis({ orgId? })` on that server; entries in it that can't be reactions, or repeat, are skipped, and an empty
  list allows none. Without a list, any single emoji is allowed, checked with `isEmoji`.
- `maxPerUser` caps how many different emoji one person uses on one record, from 1 to 100: 20 by default. At 1, reacting
  with another emoji replaces the person's reaction, and `react` returns what it replaced as `replaced`, a list that's
  empty otherwise. The database holds the cap, so reactions sent at the same moment, such as from two tabs, can't pass
  it.
- `maxEmojis` caps how many different emoji one record has, from 1 to 500: 50 by default. A swap away from an emoji
  nobody else used makes room for its new one. Two people adding new emoji at the same moment can each pass it by one.
- `reactorVisibility` says who sees who reacted: `viewers`, everyone signed in who can see the record, by default;
  `public`, also signed-out visitors of public records; or `hidden`, for anonymous reactions, only moderators and server
  code. Everyone who can see the record sees the counts.
- `checkAfterReact`, per subject type, checks a saved reaction against its record again and takes it back when the
  record went away or out of the person's reach meanwhile, as `NOT_FOUND`, or moved to another organization, as
  `CONFLICT`. It costs an access check per reaction, and is on unless set to `false`.
- A subject type can set its own `emojis`, `maxPerUser`, `maxEmojis` and `reactorVisibility`, which replace the app's.
- Emoji are stored in one spelling, from `normalizeEmoji`, so `❤` and `❤️` are one reaction. Names that aren't emoji are
  kept as they are.

## Actions

Paths start at `/api/apps/reactions`, so `/` is that address itself. Server code calls the same actions as
`app.api.reactions.<action>`. The [OpenAPI file](../../../api-reports/better-apps-reactions.openapi.json) has every
field, answer and error.

| Action                 | Address                                                                      |
| ---------------------- | ---------------------------------------------------------------------------- |
| `listReactions`        | `GET /`                                                                      |
| `listReactors`         | `GET /subjects/:subjectType/:subjectId/reactions/:emoji/reactors`            |
| `getSettings`          | `GET /subjects/:subjectType/:subjectId/settings`                             |
| `react`                | `PUT /subjects/:subjectType/:subjectId/reactions/:emoji/reactors/me`         |
| `unreact`              | `DELETE /subjects/:subjectType/:subjectId/reactions/:emoji/reactors/me`      |
| `removeReactions`      | `DELETE /subjects/:subjectType/:subjectId/reactions`                         |
| `removeEmojiReactions` | `DELETE /subjects/:subjectType/:subjectId/reactions/:emoji`                  |
| `removeUserReactions`  | `DELETE /subjects/:subjectType/:subjectId/reactors/:userId`                  |
| `removeReaction`       | `DELETE /subjects/:subjectType/:subjectId/reactors/:userId/reactions/:emoji` |

- `listReactions({ subjectType, subjectIds })` returns `{ reactions }`, each record's list by its id:
  `{ emoji, count, reacted }`, where `reacted` says whether the caller used that emoji. Up to 50 records per call. A
  record that doesn't exist, or that the caller can't see, has `null` instead of a list. Reactions are in the `emojis`
  order, or in the order their emoji were first used, so chips keep their places as counts change.
- `listReactors({ subjectType, subjectId, emoji, cursor?, limit? })` pages through who reacted with one emoji, first
  reaction first, with names and avatars from the identity adapter. It follows `reactorVisibility`: `UNAUTHENTICATED`
  for signed-out visitors when only viewers see who reacted, and `FORBIDDEN` for non-moderators when that's hidden.
- `getSettings({ subjectType, subjectId })` returns how reactions work on a record: its `emojis`, or `null` for any,
  whether they depend on the organization as `emojisByOrg`, `maxPerUser`, `maxEmojis` and `reactorVisibility`, such as
  for a picker.
- These three reads count the [access grants](../../core/better-apps/README.md#access-grants) the request carries, such
  as a share link to the record. Someone who sees the record only through one isn't among its viewers and can't moderate
  it, so they see who reacted only when that's `public`. The other calls never count a grant, so a link never lets
  anyone react.
- `react` and `unreact` take `{ subjectType, subjectId, emoji }`. Both are safe to repeat: `react` returns
  `added: false` when the person had already reacted, and `unreact` returns `removed: false` when they hadn't, or when
  another removal, such as from another tab, got there first.
- Callers `canModerate` allows, and server code, remove anyone's reactions. A role counts only in its own organization,
  so nobody moderates another one's records. `removeReactions({ subjectType, subjectId })` removes all of a record's,
  `removeEmojiReactions` one `emoji`'s, `removeUserReactions` one `userId`'s, and `removeReaction` the one reaction of a
  `userId` with an `emoji`. Each call removes up to 100 and returns `{ removed, done }`; call it again until `done` is
  `true`. The browser client does that for you. `removed` is 0 when there was nothing to remove.
- Server code calls them for a user by passing `actor`, or for a signed-out visitor with `actor: null`. Server code that
  passes neither an actor nor a request is [trusted](../../core/better-apps/README.md#trusted-calls): it reads and
  removes without access checks, but can't react, since a reaction is always someone's.
- Errors are `ReactionsError`s: `UNAUTHENTICATED`, `NOT_FOUND` for records the caller can't see, `FORBIDDEN` when
  `canReact` or `canModerate` refuses, `INVALID_INPUT` for an emoji the record doesn't allow, `LIMIT_EXCEEDED` past
  `maxPerUser` or `maxEmojis`, and `CONFLICT` when a person's reactions on a record keep changing while one is saved.

## Records that change

Reactions keep the organization of the record when they were made. When a record moves to another organization, its
reactions stay hidden, and don't count toward anyone's limit there, until server code calls
`app.api.reactions.moveSubject({ subjectType, subjectId, toOrgId })`. A person who reacted with the same emoji in both
organizations keeps one, and the other is removed with the reason `merged`. Call
`removeSubject({ subjectType, subjectId })` when a record is deleted, and `removeUser({ userId, orgId? })` when a person
leaves the app, or one organization. These actions are server only. Each call does one page, removing or moving up to
100 reactions, and returns `done`, so no request takes long however busy the record or person. Call again, such as from
a queue or a scheduled job, until `done` is `true`. A page whose batch fails, such as one that lost a race with another
removal, is read again.

With reactions on comments' threads or comments, reactions follow comments' events instead: a deleted comment or thread
loses its reactions, a deleted comment can't get new ones, even one saved while it was being deleted, and a thread that
moves takes its and its comments' reactions along. Each delivery handles one page of up to 100 reactions, however many
comments the thread has. A move's page is tried once, and one whose writes fail, such as on a reaction that landed
meanwhile, waits for the next run. What's left continues with reactions' own `cleanup.continued` event in the next
`app.deliverEvents()` run, so call it from a scheduled job.

Reactions keep where they expect each thread they follow to be in `reactionMove`: the organization of the move they're
following, or deleted. A move takes that place only when the thread is in its organization, since the move that
committed last is the one that put it there, whenever its event was emitted or arrives. So a move whose thread has moved
on, such as one whose delivery is retried after a newer move, never runs. Each claim writes the place again only while
it's still what the move read, so a move that read it before a newer move's claim fails, and is refused when retried. A
move continues only while it holds the place and the thread is still in its organization, so an older move never undoes
a newer one, and once a page of it runs while the thread is elsewhere, it stops for good. Each page's batch also checks
that its move still holds the place, so a newer move that lands while a page runs makes the page's writes fail, and the
older move stop, rather than undo the newer one's work. The thread's deletion takes the place, which stops a move even
to no organization, for as long as the row is kept. Two moves to the same organization share the place. A comment
deleted during a move doesn't stop it: the move carries on with the thread's other comments, and the comment's own
deletion takes its reactions. Subject types reactions are no longer set up on are skipped. The events it listens to are
kept in the core's outbox table, which `better-apps generate` adds.

## Events

`reaction.added` and `reaction.removed` carry the record, its organization, the user and the emoji. A person's own
changes also carry `count`, how many reactions with that emoji the record had just after, as the change read it.
`reaction.removed` also says why, as `reason`: `unreacted`, `replaced` by another emoji, `moderated`, `subjectRemoved`,
`userRemoved`, `merged` when its record moved, or `withdrawn` when its record went away while it was saved. Each removal
is reported once, even when two removals of one reaction race, and removing a record or a person emits it for each of
their reactions, marked `bulk`. Every removal writes a row to `reactionRemoval` for that. Each page of a bulk removal
also emits `subject.changed` for every record it touched, written with the page, so browsers hear of the pages done even
when a job stops partway. Each page of a move emits `subject.moved` for every record it moved reactions on, the same
way, so a record without reactions gets none, and a busy one may get one per page. `subject.removed` and `user.removed`
follow the actions above once they're done.

`move.finished` follows the last page of a thread's move, once the reactions on the thread, and on the comments its
`thread.moved` event listed, are all in the new organization. It carries the thread as `subjectType` and `subjectId`,
`fromOrgId`, `toOrgId`, and `moveEventId`, the id of that `thread.moved` event, which tells two moves of a thread apart.
It's written with the last delivery's removal from the outbox, under an id derived from that delivery, so a retried
delivery emits it once, and it reaches subscribers in the next `app.deliverEvents()` run. Delivery is at least once, as
for every event, so skip an event id you've already handled. A move stopped by a newer move of the thread, or by its
deletion, emits none. When a thread moves away and back before an older move to the same organization runs again, as
when no delivery run comes between the two moves, both moves run and report `move.finished`, each with its own
`moveEventId`. Browsers never get it.

`toClientEvent({ event, viewer, request? })`, a server-only action, turns a reaction event into one a viewer's browser
may see, or `null` when they can't see the record. With the viewer's request, grants it carries count as they do for
reads. Its `mine` says whether the viewer made the change, and its `userId` is `null` when `reactorVisibility` keeps who
reacted from that viewer. Removals marked `bulk` aren't sent to browsers; instead `subject.changed` and `subject.moved`
become one `subject.changed` client event for the record, so browsers load it again.
`toClientEvents({ event, viewers })` does the same for many viewers, each `{ actor, request? }`, in order, for a live
updates feature with many connections. It makes one `canViewMany` call by the app's rules, and one for the grants the
refused viewers' requests carry, which each granting feature answers for all of them at once.

`reaction.added` and `reaction.removed` say
[which organization they're about](../../core/better-apps/README.md#which-organization-an-event-is-about), so a feature
that [hears every event](../../core/better-apps/README.md#hearing-every-event) gets them, with everything in them:

- **About**: the record they're on, such as a comment.
- **Restricted**: reactions on a type of record whose `reactorVisibility` is `hidden`, since they say who reacted, and
  on a record that's restricted, such as a comment in a thread for staff. So are those that went with their record or
  their person, with the reason `subjectRemoved` or `userRemoved`.
- **Stays inside**: `subject.changed`, `subject.moved`, `subject.removed`, `user.removed`, `move.finished` and
  reactions' own `cleanup.continued`.

## In the browser

If the server denies access to a record, the client clears its reactions and the lists of people who reacted. On a 401,
the client clears cached data for the session. If only the names require sign-in,
`reactionsRepository.views.useSubjectReactions` reloads the counts so visitors can still see public reactions. A
temporary outage keeps the last successful result.

`@better-apps/reactions/client` keeps reactions in a store any framework can bind to, with no server code in the bundle:

```ts
import { createReactionsClient } from "@better-apps/reactions/client"
import { reactionsHttp } from "@better-apps/reactions/http"
import { createBetterAppsClient } from "better-apps/client"

const client = createBetterAppsClient<App>({ http: { reactions: reactionsHttp } })
const reactions = createReactionsClient(client)
await reactions.load("invoice", ["inv-1", "inv-2"])
await reactions.toggle({ subjectType: "invoice", subjectId: "inv-1", emoji: "👍" })
```

- The Better Apps client needs `reactionsHttp`, the addresses of the calls.
- `load` [batches requests](../../core/better-apps/README.md#batching-record-loads) for up to 50 records at a time. Only
  callers that requested records on a failed page receive that error. The first load of a subject type also loads its
  settings, so a swap shows at once when each person has one reaction.
- `react`, `unreact` and `toggle` show the change at once. The store keeps what the server confirmed apart from this
  tab's writes still going, which show on top of it, so a load or live event that lands meanwhile keeps them, and a
  refused write simply stops showing. Writes to one record go to the server in order, so quick toggles end where the
  last one left them. Emoji are stored in the server's spelling.
- `subjects[key].pending` lists the emoji still waiting for the server.
- Each record has a version, raised by every answer, write and live event, even before it first loads. The viewer's own
  changes made while a load was under way are made again on its answer, since they're set rather than counted, so an
  older answer never undoes them. When someone else's change or a `subject.changed` event came meanwhile, the answer may
  or may not have it, so it's dropped and the record loads again.
- `applyEvent` applies an event from `toClientEvent` once. A `subject.changed` event loads the record again. The
  viewer's own changes are set, not counted, so one that arrives both as an answer and as a live event counts once.
  Someone else's shows at once. When its `count` doesn't match what the store then shows, such as for a change already
  in a load, the record loads again; changes that come while it loads make it load once more.
- When the record's settings list its emoji, a new chip shows where a load will put it. Lists that depend on the
  organization are used per record, once `loadSettings` has loaded that record's. `loadReactors` and `isPending` take
  any spelling of an emoji.
- `removeReactions({ subjectType, subjectId, emoji?, userId? })` removes reactions for moderators: all of them, or one
  emoji's, one person's, or both. It calls the server until it's done, then loads the record again.
- `loadReactors` and `loadMoreReactors` fill `reactors` and `users` for tooltips. Lists of who reacted aren't changed in
  place: any write, live event or removal on a record marks its lists `stale`, including one whose page was on its way
  meanwhile, and a stale list keeps showing until it loads again. `reactionsRepository.views.useReactors` loads a stale
  list again, one load at a time, and returns `stale`. `loadSettings` fills `settings`.
- `dehydrate` and `hydrate` carry a server render's loads to the browser. `reset` empties the store and cancels calls
  under way when the signed-in person changes without a page load.
- `normalizeEmoji` is exported here too, for pickers that compare emoji.

`@better-apps/reactions/react` has hooks over the same store, with no UI:

```tsx
import { reactionsRepository } from "@better-apps/reactions/react"

const { reactions, toggle, isPending, writeError } = reactionsRepository.views.useSubjectReactions({
  subjectType: "invoice",
  subjectId
})
const { userIds, users } = reactionsRepository.views.useReactors({ subjectType: "invoice", subjectId }, "👍")
const { data: settings } = reactionsRepository.useReactionSettings({ subjectType: "invoice", subjectId })
```

Records that mount together, such as every comment in a thread, load in one call.

`reactionsRepository.views.useSubjectReactions` reports a `writeError` only if the most recent toggle on the current
record fails. Starting another toggle, switching records or resetting the client clears the error.

## Tables

`reaction` holds the reactions. Unique indexes on the record, its organization, the user and either the emoji or the
reaction's `slot`, its place among the person's reactions on the record, keep each emoji once per person and the limit.
Counts and first uses are grouped from an index on the record, organization and emoji. `reactionRemoval` remembers each
reaction removed in the last hour by its id, so a second removal of it fails rather than being reported twice.
`reactionMove` holds where reactions expect each comments' thread whose move or deletion they followed to be, keyed by
the thread's id, with a new `claim` each time a move takes it, until no move or deletion has written it for 30 days. Run
`better-apps generate` from [`@better-apps/cli`](../../tooling/cli/README.md) to add them to your schema.

## Query repository

Use `createReactionsRepository<typeof app>().endpoints` from `@better-apps/reactions/query` in loaders and
`createReactionsRepository<typeof app>()` from `@better-apps/reactions/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
