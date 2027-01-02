# @better-apps/comments

Comment threads on any record an app owns, such as an invoice, a ticket or a preview deploy, optionally pinned to a spot
inside it. Comments store only the record's type and id; the app's subject types say who can see it, and the rules here
who can comment, with or without an account. Every write is one atomic batch through
[`@better-apps/database-drizzle`](../../adapters/database-drizzle/README.md), on Cloudflare D1 as on any other SQL
database.

## Usage

```ts
import { elementAnchor } from "@better-apps/anchors"
import { comments, CommentsError } from "@better-apps/comments"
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
    comments({
      subjects: {
        invoice: {
          canComment: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId),
          canModerate: ({ actor }) => actor.roles.includes("admin"),
          visibility: { staff: ({ actor }) => actor.roles.includes("staff") }
        }
      },
      anchors: [elementAnchor()],
      hooks: {
        before: {
          resolveThread: ({ actor, thread, input }) => {
            if (thread?.createdBy !== actor?.userId) {
              throw new CommentsError("FORBIDDEN", "Only the thread's creator can resolve it.")
            }
            return input
          }
        }
      }
    })
  ]
})

const { thread } = await app.api.comments.createThread(
  { subjectType: "invoice", subjectId: "inv_42", comment: { text: "Is this total right?" } },
  { request }
)
```

Browsers call the same actions through `app.handler`, at [the addresses below](#actions). Run `better-apps generate` to
add its tables, `btap_comments_thread` and `btap_comments_comment`, to your schema.

## Actions

Paths start at `/api/apps/comments`. Server code calls the same actions as `app.api.comments.<action>`. The
[OpenAPI file](../../../api-reports/better-apps-comments.openapi.json) has every field, answer and error.

| Action                        | Address                                                     | Returns                                       |
| ----------------------------- | ----------------------------------------------------------- | --------------------------------------------- |
| `listThreads`                 | `GET /threads`                                              | `{ threads, cursor, users, viewer }`          |
| `createThread`                | `POST /threads`                                             | 201 `{ thread, comment, droppedMentions }`    |
| `getThread`                   | `GET /threads/:threadId`                                    | `{ thread, comments, cursor, users, viewer }` |
| `updateThread`                | `PATCH /threads/:threadId`                                  | `{ thread }`                                  |
| `deleteThread`                | `DELETE /threads/:threadId`                                 | 204, nothing                                  |
| `updateAnchor`                | `PUT /threads/:threadId/anchor`                             | `{ thread }`                                  |
| `removeAnchor`                | `DELETE /threads/:threadId/anchor`                          | `{ thread }`                                  |
| `resolveThread`               | `PUT /threads/:threadId/resolution`                         | `{ thread }`                                  |
| `reopenThread`                | `DELETE /threads/:threadId/resolution`                      | `{ thread }`                                  |
| `listComments`                | `GET /threads/:threadId/comments`                           | `{ comments, cursor, users, viewer }`         |
| `reply`                       | `POST /threads/:threadId/comments`                          | 201 `{ thread, comment, droppedMentions }`    |
| `getComment`                  | `GET /comments/:commentId`                                  | `{ comment, users, viewer }`                  |
| `editComment`                 | `PATCH /comments/:commentId`                                | `{ comment, droppedMentions }`                |
| `deleteComment`               | `DELETE /comments/:commentId`                               | `{ comment, threadDeleted }`                  |
| `countThreads`                | `GET /thread-counts`                                        | `{ counts }`                                  |
| `suggestMentions`             | `GET /threads/:threadId/mention-suggestions`                | `{ users }`                                   |
| `suggestMentionsForNewThread` | `GET /subjects/:subjectType/:subjectId/mention-suggestions` | `{ users }`                                   |

- `listThreads({ subjectType, subjectId })` lists a record's threads, 20 a page unless `limit` says, up to 100. `sort`
  is `lastActivityAt`, the default, or `createdAt`, and either way the latest come first. `status`, `anchorKind` and
  `additionalFields` narrow it down, and `hasAnchor` picks the threads pinned to a spot, or with `false`, the ones on
  the whole record.
- `getThread` returns the first 20 comments, oldest first, and `listComments` the ones after its `cursor`, 20 a page or
  up to 100.
- `countThreads({ subjectType, subjectIds })` counts up to 50 records in one grouped query. Each has `{ open, total }`
  by its id, or `null` when it doesn't exist or the caller can't see it.
- `suggestMentions` suggests people for a comment in a thread, and `suggestMentionsForNewThread` for one that starts a
  thread on a record.
- `additionalFields` has the values of the columns the app added: the thread's in `createThread` and `updateThread`, and
  the comment's in `reply` and in `createThread`'s `comment`. Answers have them beside the other fields.
- Reads of threads and comments return the users they name, from the identity adapter's `getUsers`. Users it can't find
  are left out, so show them as "Former user".
- Those reads also return a `viewer`: the `author` the caller's comments would have, and whether they `canComment` and
  `canModerate`. Each comment says whether it's `mine`, for whoever asked. So a page shows the right buttons without
  repeating the app's rules.
- A thread or comment on a record outside organizations has `orgId: null`.
- Server only: `removeSubject`, `moveSubject`, `removeUser`, `removePerson` and `recountThreads` for upkeep,
  `canViewThread` for other features' recipient checks, and `toClientEvent` and `toClientEvents` for live updates.

## Access

- The app declares each subject type in `createBetterApps`, with `canView`, `getOrgId` and `publicRead` (see
  [Subjects](../../core/better-apps/README.md#subjects)). Comments add `canComment` for each, and optionally
  `canCommentWhenShared`, `canModerate`, extra visibilities such as `staff`, a `metadata` schema and `canMention`.
- One rule decides whether someone can see a thread: its organization must be its subject's, the subject's `canView`
  must pass, and the actor must pass the thread's visibility check. Reads, mentions and live updates all use it.
- **A role counts only in its own organization.** Someone moderates only records of the organization they're acting in,
  and on a public record, extra visibilities and mention suggestions are for its organization's people. So a rule such
  as `actor.roles.includes("admin")` never lets another organization's admin in. A record outside organizations has no
  such limit.
- Threads and comments are subject types too, `comments.thread` and `comments.comment` (`commentSubjectTypes`), so other
  features can attach to them. Whoever can see a thread can see it and its comments, except deleted comments, which
  nobody can see as records any more.
- `NOT_FOUND` means the caller can't see it, and `FORBIDDEN` that they can see it but can't do this. Signed-out callers
  get `UNAUTHENTICATED`, except signed-out readers of public subjects, who get text with names and no user ids.
  `countThreads` refuses nobody, and answers `null` for each record the caller can't see.
- Every action counts what the request says is [shared](../../core/better-apps/README.md#access-grants) with its
  visitor, such as a link they opened. Someone the app's rules refuse then reads the subject's default threads as a
  signed-out reader does, with names and no user ids. They can write only where the app says so, as
  [Visitors without an account](#visitors-without-an-account) describes. What's shared of the subject is shared of its
  default threads and their comments too, as `comments.thread` and `comments.comment` subjects, so their reactions show.
- Server code that passes neither an actor nor a request is [trusted](../../core/better-apps/README.md#trusted-calls),
  so it skips access checks. With `actor: null`, it's a signed-out caller. A trusted call still needs an `author` to
  write: a user, a guest, or an external or system author with a name and an optional id.

## Visitors without an account

Sharing a record, such as with a [short link](../short-links/README.md#access-through-a-link), lets people read its
comments. `canCommentWhenShared` says whether it also lets them comment:

```ts
comments({
  subjects: {
    invoice: {
      canComment: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId),
      // `metadata` is what this app stored on the link.
      canCommentWhenShared: ({ share }) => share.metadata?.canComment === true
    }
  }
})
```

- It means what `canComment` means for a member: starting threads, replying, resolving and reopening them, and changing
  their own. Nobody can, without it. It's asked when `canComment` doesn't already allow it, once for each `share`, and
  one yes is enough. It counts on every request, so turning a link off, or changing its metadata, stops the next
  comment.
- It also gets the `actor`, or `null` for someone who isn't signed in, and the record. An app where people sign in to
  comment adds `Boolean(actor) &&`.
- `canComment` only ever runs for signed-in users who can see the record by the app's own rules, so one that always
  returns `true` doesn't let in anyone with a link.
- Sharing reaches a record's default threads, never extra visibilities such as `staff`, and never lets anyone moderate.

### Who they comment as

| Visitor                       | `authorType` | `authorName`                                |
| ----------------------------- | ------------ | ------------------------------------------- |
| Signed in                     | `user`       | `null`: look their name up with their id    |
| A person a share was made for | `external`   | The name on the share                       |
| A guest                       | `guest`      | The name they typed, or `""` if they didn't |

- A guest is told from the next one by [a cookie](../../core/better-apps/docs/visitors.md#the-guests-id), so they can
  change their own comments and nobody else's. Anyone can type any name, so say "Guest" beside it.
- **A write from someone without an account says whose it is.** It sends back the `author` a read showed in its
  `viewer`, with the name a guest typed. When that's no longer who the visitor is, the write is refused: with
  `UNAUTHENTICATED` when a user's session ended, and `CONFLICT` when it's now someone else. So what a member types in a
  page left open never goes out as a guest's, and what Ann types never as Sam's. The [client](#in-the-browser) does this
  by itself, and server code passes `author` in the input. A signed-in user can leave the `author` out.
- An API client sends the `author` in the `Shown-Author` header, as JSON with every character outside printable ASCII
  written as `\uXXXX`: `Shown-Author: {"type":"guest","name":"Jos\u00e9","id":"0b7c9f2e"}`.
- For a person a share was made for, the `id` in `viewer` is a hash, so a forwarded link doesn't show their address.
- Threads hold `createdByType` and `resolvedByType` beside `createdBy` and `resolvedBy`, so only users are looked up at
  the identity provider.

### What they see

Names, but no user ids, no metadata and no staff threads, in reads, writes and live events alike. Mentions in a `text`
come as names. Others' comments have no `body`, since the app's JSON can hold anything, and their own keep theirs, so
they can edit them. A mention they type stays plain text, and `suggestMentions` refuses them with `FORBIDDEN`, since it
would list an organization's members.

Where the subject type has a `metadata` schema, they can give a thread metadata when they start it. Changing it later is
`FORBIDDEN`, since they'd replace what others stored there without seeing it.

### Erasing someone

`removePerson({ id, orgId? })` erases someone who never had an account, such as a client who leaves: their words, their
name and their id, on deleted comments too. The comments stay, empty, so threads keep their shape. The `id` is the
share's `person.id`, which for a short link is the email address in lowercase, so the same one goes to
`shortLinks.removePerson`. It takes a guest's id too. Without `orgId`, it covers every organization, and with `null`,
only records of none. It works in steps, so call it until it's `done`:

```ts
while (!(await app.api.comments.removePerson({ id: "sam@client.example", orgId })).done);
```

## Before hooks

Before hooks run after the access check, keyed by action. They get the `actor`, or `null` for a visitor without an
account; the `author` the write belongs to, with the name a guest typed; the `request`, or `null` for server code
without one; the `thread`, or `null` for `createThread`; and the `input`, without the `author`. They return the input,
changed or not, or throw. They can't change the subject or thread, or add fields the action doesn't have. So an app can
ask guests for a name, and limit how fast an address writes:

```ts
hooks: {
  before: {
    reply: async ({ author, request, input }) => {
      if (author.type === "guest" && author.name === "") {
        throw new CommentsError("INVALID_INPUT", "Add your name to reply.")
      }
      if (author.type !== "user") {
        await limits.check(request?.headers.get("cf-connecting-ip"))
      }
      return input
    }
  }
}
```

- A hook that throws a `CommentsError` returns its code; any other error returns `REJECTED_BY_HOOK`. A link for anyone
  can attract spam, so an app that lets guests comment should limit them here.
- `createThread`'s input has the first comment in `comment`, so a check on what people write reads `input.comment.text`
  there and `input.text` in `reply` and `editComment`.
- A hook can also write the `text` itself, from the `body`. Then what search, emails and mentions go by always matches
  what the page shows, whatever a browser sent.
- Moving a thread runs `updateAnchor`, and taking it off its spot runs `removeAnchor`.
- What's already done runs no hook, so a repeat isn't refused: deleting a deleted comment, resolving a resolved thread,
  reopening an open one, and taking a thread off its spot when it has none.

## Writes

- Ids are ULIDs a client may generate. Repeating a write with the same ids, author and content returns what the first
  attempt wrote. Reusing your own id for different content is a `CONFLICT`, and an id someone else's row holds is
  `INVALID_INPUT`.
- `commentCount` and `lastActivityAt` change in the same batch as the comments they describe, so they're always exact.
- Deleting a comment clears its text and keeps its place, and editing it then is a `CONFLICT`. Deleting a thread's last
  comment deletes the thread.
- `updateThread`, `updateAnchor`, `removeAnchor` and `editComment` write nothing and emit no event when nothing would
  change.
- Replying to a resolved thread reopens it, running the `reopenThread` hook too.
- A comment's `text` and `body` are capped at 16 KB each, anchors and metadata at 4 KB, and mentions at 20 per comment.
  More is `INVALID_INPUT`. Mentioned users who can't view the thread aren't notified; only moderators are told who was
  dropped.

## What a comment says

Every comment has a `text`, which is plain text. Search, emails and mentions go by it. It can also have a `body`, which
is any JSON the app wants to keep with it, such as what its editor writes:

```ts
await app.api.comments.reply(
  { threadId, text: `Can ${mentionToken("sam")} check the tax?`, body: editor.getJSON() },
  { request }
)
```

- Comments store the `body` and hand it back. They never look inside it, so the app decides what's in it and how to show
  it. Without one it's `null`, and the app shows the `text`.
- A mention is a token in the `text`, such as `@[user:u_123]`, which `mentionToken(id)` from
  [`@better-apps/mentions`](../mentions/README.md) builds. A literal `@[` is written `\@[`. An editor that keeps
  mentions in its own way writes them as tokens in the `text` too, or nobody hears about them.
- An edit replaces both, so an edit without a `body` leaves the comment without one.
- With `comments({ body: schema })`, any [Standard Schema](https://standardschema.dev) such as Zod's checks the `body`
  before it's saved. What it returns is what's stored, so it can also drop what the app doesn't show. It gives the
  `body` its type, in calls, hooks and answers. Comments saved before the schema changed are returned as they are.

## Anchors

- Anchors come from [`@better-apps/anchors`](../anchors/README.md). `elementAnchor()` pins threads to an element, found
  with a selector that may use only ids, data attributes, tag names and structural positions. Add others with
  `defineAnchor({ kind, schema })`.

## Mentions

Mention checks and suggestions come from `@better-apps/mentions`, so every feature that mentions people treats them the
same. To let each user list the comments that mention them, add the mentions feature with comments as a source:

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

Each mention's record is the comment, `comments.comment`, and its group the thread. Edits drop users a comment no longer
mentions, deleting a comment or thread removes its mentions, and a thread that moves to another organization takes its
mentions along.

## In the browser

A refused thread list clears the record’s other filters, comments and counts. A 401 on a list clears the session’s
cached records. A temporary outage keeps the last successful result.

The app's client needs `commentsHttp`, the addresses of the calls:

```ts
import { commentsHttp } from "@better-apps/comments/http"
import { createBetterAppsClient } from "better-apps/client"

const client = createBetterAppsClient<App>({ http: { comments: commentsHttp } })
```

`@better-apps/comments/client` keeps threads, comments, lists and counts in a framework-free store, and
`@better-apps/comments/react` reads it with hooks. Neither has UI or an editor; apps bring their own composer and pin
styles.

```tsx
import { commentsRepository } from "@better-apps/comments/react"

function InvoiceComments({ invoiceId }: { invoiceId: string }) {
  const invoice = { subjectType: "invoice", subjectId: invoiceId }
  const { threads, viewer } = commentsRepository.views.useThreads(invoice)
  const createThread = commentsRepository.useCreateThread()
  const post = (text: string, guestName?: string) =>
    createThread.mutateAsync({ ...invoice, comment: { text }, guestName })
  return (
    <>
      {viewer?.canComment && <Composer askName={viewer.author?.type === "guest"} onPost={post} />}
      {threads.map((thread) => (
        <Thread key={thread.id} id={thread.id} />
      ))}
    </>
  )
}
```

Hooks need a `BetterAppsProvider` from [`@better-apps/react`](../../integrations/react/README.md) around them.

- Writes are optimistic: the client makes each new thread's and comment's ULID, so a change shows at once under its
  final id, and a retry can't duplicate it. If the server refuses a write, the client removes that change and returns
  the server's error. Live updates, completed reads and other pending writes remain visible. `isPending(id)` from
  `commentsRepository.views.useThread` says which items are still waiting. Deleting a thread that's already gone, such
  as in another tab, counts as done.
- `applyEvent` takes events from `toClientEvent`, such as from a live updates feature, and ignores ones it has applied
  and comments it already has. A thread that gets a new comment moves to the top of lists by activity.
- `dehydrate()` and `hydrate(snapshot)` carry a server render's loads to the browser, so the first paint has threads.
  Each Better Apps client has one store, so a router that hydrates `createCommentsClient(client)` and hooks under a
  `BetterAppsProvider` with that client share it.
- The store holds what one person could see. If someone else signs in without a page load, call `reset()` or create a
  new Better Apps client, so they never see the previous person's threads. `reset()` also cancels calls still under way,
  which reject with `ABORTED`; a mutation hook whose write was cancelled goes back to `idle`.
- The store resets itself when a read turns out to be for someone else, such as after a session ended in another tab,
  and what's on screen loads again for them. `viewer` is `null` until it has, so a composer shown only while
  `viewer.canComment` goes with whatever the previous person was typing. `onReset(listener)` hears each reset, to clear
  what the app keeps elsewhere, such as drafts, or to load the rest of the page again.
- Every write sends the `author` its page last showed. A new thread's comes from the record's list, or without one, from
  the thread that loaded first. Handle `UNAUTHENTICATED` by asking for a sign-in, and `CONFLICT` by loading that list or
  thread again, or calling `reset()`.
- A write can name its own `author` instead, such as `{ ...viewer.author, name: "Kim" }` for a guest. It's sent as it
  is.
- `guestName` on `createThread` and `reply` is a guest's name for that comment. The store keeps it for their next ones,
  as `viewer.author.name`, until the page reloads. It wins over the name in an `author`, and does nothing for anyone
  else.
- To place a pin, pass a thread to `useAnchorPosition` from `@better-apps/anchors/react`, or `resolveAnchor` from
  `@better-apps/anchors/dom`.
- Dates in core fields are `Date`s again in the store. Dates in additional fields stay ISO strings.
- `ThreadOf` and `CommentOf` name a thread and a comment as the hooks return them, with the app's additional fields,
  such as for a component's props: `ThreadOf<AppCommentsTypes<typeof app>>`.

### Hooks

Each write hook returns a TanStack mutation. Use `mutateAsync` when the caller needs the answer or handles a refusal.
Use `mutate` to start a write without awaiting it. Both paths show optimistic changes and roll them back on failure.

```tsx
// A record's threads, the first 20 to start with.
const { threads, viewer, users, state, error, hasMore, loadMore, refresh } = commentsRepository.views.useThreads(
  invoice,
  { status: "open" }
)

// A thread and its comments, oldest first. `isPending(id)` is true for one the server hasn't answered about yet.
const { thread, comments, viewer, isPending } = commentsRepository.views.useThread(threadId)
comments.map((comment) => (comment.mine ? <OwnComment comment={comment} /> : <Comment comment={comment} />))

// Open and total threads for a list of records, such as badges in a table. Lists over 50 take several calls, and a
// record the viewer can't see counts as zero.
const counts = commentsRepository.views.useThreadCounts("invoice", invoiceIds)
counts["inv_42"]?.open

// People to mention, for a thread or for a record without one yet. There are none for people a share let in.
const { suggestions, search } = commentsRepository.views.useSuggestMentions({ threadId })
await search("priya")

const createThread = commentsRepository.useCreateThread()
await createThread.mutateAsync({ ...invoice, comment: { text: "Is this total right?" }, guestName: "Kim" })

const reply = commentsRepository.useReply()
await reply.mutateAsync({ threadId, text: "Yes, it includes tax." })

const editComment = commentsRepository.useEditComment()
await editComment.mutateAsync({ commentId, text: "Yes, tax is in it." })

const deleteComment = commentsRepository.useDeleteComment()
await deleteComment.mutateAsync({ commentId })

const resolveThread = commentsRepository.useResolveThread()
await resolveThread.mutateAsync({ threadId })

const reopenThread = commentsRepository.useReopenThread()
await reopenThread.mutateAsync({ threadId })

const updateThread = commentsRepository.useUpdateThread()
await updateThread.mutateAsync({ threadId, visibility: "staff" })

const updateAnchor = commentsRepository.useUpdateAnchor()
await updateAnchor.mutateAsync({ threadId, anchor: { kind: "element", value: { selector: "#total" } } })

const removeAnchor = commentsRepository.useRemoveAnchor()
await removeAnchor.mutateAsync({ threadId })

const deleteThread = commentsRepository.useDeleteThread()
await deleteThread.mutateAsync({ threadId })

// The store itself, for everything else.
const comments = useComments<typeof app>()
useEffect(() => comments.onReset(() => router.invalidate()), [comments])
```

## Events

`thread.created`, `thread.updated`, `comment.created`, `comment.edited` and `comment.deleted` (both with the previous
`text` and `body`), `comment.mentioned` (one per mention), `thread.resolved`, `thread.reopened`, `thread.anchorUpdated`
(with the previous anchor), `thread.deleted`, `thread.moved`, `subject.moved`, `subject.removed`, `user.removed` and
`person.removed`. They're written to the core's outbox in the same batch as the change and delivered at least once, with
the `author` whose write it was. One can arrive after a newer one, such as an edit after the comment's deletion, so
check the comment before acting on its text. They stay on the server; `toClientEvent({ event, viewer, request? })` turns
one into what a viewer's browser may see, with whether the comment is theirs. With the viewer's request, what's shared
with them counts as it does for reads. `toClientEvents({ event, viewers })` does the same for many viewers, each
`{ actor, request? }`, in order, with their access checked together, so each feature that shares records answers for all
of them in one call. Pass each connection's request, since two guests see the same comment differently.

`thread.deleted` and `thread.moved` list the thread's `commentIds`, so features attached to its comments, such as
reactions, can clean up or move along. `removeSubject` emits `thread.deleted` for each thread it deletes, and
`moveSubject` emits `thread.moved`, with `fromOrgId`, for each thread it moves. `person.removed` carries the person's
`id`, any `orgId`, and the `commentIds` erased in that step, so a feature that copied their words can erase them too.

Every `thread.*` and `comment.*` event says
[which organization it's about](../../core/better-apps/README.md#which-organization-an-event-is-about), so a feature
that [hears every event](../../core/better-apps/README.md#hearing-every-event) gets it:

- **About**: the record that the thread is on.
- **Restricted**: everything in a thread that only some people see, such as one for staff, and in one on a record that
  the app says is restricted. So is the update that opens a thread to everyone, since `previous` can have what only
  staff saw until then.
- **Left out**: what a comment said before it was edited or deleted, in `previousText` and `previousBody`, and
  `fromOrgId`.
- **Stays inside**: `subject.moved`, `subject.removed`, `user.removed` and `person.removed`.

`comments.thread` and `comments.comment` answer `isRestricted` by the same rule, and for one that's gone, so what other
features attach to them, such as reactions, follows it too.

## Query repository

Use `createCommentsRepository<typeof app>().endpoints` from `@better-apps/comments/query` in loaders and
`createCommentsRepository<typeof app>()` from `@better-apps/comments/react` for typed hooks. Both use the
[same client cache](../../core/query/README.md).

You can reply, resolve, reopen, or edit a thread or its anchor with just the thread ID and the fields to change. The
repository loads the thread first if it isn't cached. If that read detects a viewer change, the write is cancelled.
After a write, mounted lists filtered by anchor or additional fields reload from the server.

Editing a thread keeps the loaded pages together, so refreshing the list still includes the threads you paged to. If the
viewer changes while the app is showing an optimistic edit, the client cancels the pending write.
