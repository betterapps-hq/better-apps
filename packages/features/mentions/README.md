# @better-apps/mentions

Mentions of people in text, such as `@Ada` in a comment, shared by every feature that has them. It has the mention
tokens, checks of who may be mentioned, suggestions as someone types, and a `mentions` feature that records who was
mentioned where, so each user can list their mentions, such as in an inbox.

## Tokens

A mention is stored as a token, `@[user:<id>]`, so a renamed user's mentions stay right. A literal `@[` is written
`\@[`.

- `mentionToken(userId)` builds one.
- `parseMentions(text)` returns the users a text mentions, each once, in order.
- `replaceMentions(text, names)` turns tokens into `@Name` for previews and emails, with "Former user" for users `names`
  can't name.

## Checks and suggestions

Features check mentions through a scope: the identity adapter, the organization of the record, and an `allowed` callback
that says which users may be mentioned there, such as whoever can see it.

- `checkMentions(scope, userIds, authorId)` splits the users a text mentions into `allowed` and `dropped`. Users outside
  the organization are dropped, and the author is skipped.
- `suggestMentions(scope, query, limit)` searches the organization's members with the identity adapter's `searchUsers`,
  keeping only users who may be mentioned. It finds people by any part of their name, and by their email address only
  when it's typed in full, so nobody can work out an address from the suggestions. Check that whoever asks may see who's
  in the organization before you call it.

## The mentions feature

```ts
import { commentMentions, comments } from "@better-apps/comments"
import { mentions } from "@better-apps/mentions"

createBetterApps({
  database,
  identity,
  subjects,
  features: [comments(options), mentions({ sources: [commentMentions] })]
})
```

- Sources turn another feature's events into mentions, such as comments' `commentMentions`. Declare one with
  `defineMentionSource({ feature, subjectTypes, events })`, where each event returns mentions to `add`, records to
  `edit`, `move` or `remove`, groups to move or remove with `moveGroups` and `removeGroups`, and users to remove with
  `removeUsers`. Redelivered events are safe. `events` checked with `satisfies MentionHandlers<CommentsEventData>` has
  each event's data typed.
- Each mention has the user mentioned, the author, the record holding it as a subject, such as `comments.comment`, an
  optional group, such as the thread, and an excerpt of up to 280 characters with mentions as tokens.
- `listMentions({ cursor, limit })` lists the signed-in user's mentions in the organization they're acting in, newest
  first, 20 a page by default and at most 100, with the users they name. Over HTTP it's `GET /api/apps/mentions`. To
  call it from a page, pass `mentionsHttp` from `@better-apps/mentions/http` to the app's client, as in
  `createBetterAppsClient<App>({ http: { mentions: mentionsHttp } })`. Access is checked when listing, through the app's
  subject types, so mentions in records the user can no longer see stay hidden. Access grants the request carries, such
  as a share link the user opened, count too.
- Mentions follow a record that moves to another organization: they're listed in the one it's in now, and no longer in
  the one it left. A source reports a move with `move: [{ subjectType, subjectId }]` for a record, or
  `moveGroups: [groupId]` for a group whose records all moved, such as a thread. It never says which organization, since
  events can arrive late or out of order. Mentions asks the subject type's `getOrgId` instead, when it adds a mention
  and when one moves. With comments as a source, call `app.api.comments.moveSubject` when a record moves, and the
  mentions in its threads follow.
- `removeUser({ userId })`, from server code only, removes every mention a user made or received.

Run `better-apps generate` to add its table, `btap_mentions_mention`, to your schema.

## Query repository

Use `createMentionsRepository<typeof app>().endpoints` from `@better-apps/mentions/query` in loaders and
`createMentionsRepository<typeof app>()` from `@better-apps/mentions/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).
