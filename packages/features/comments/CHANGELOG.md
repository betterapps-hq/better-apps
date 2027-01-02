# Change Log - @better-apps/comments

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.12.2

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Bump @better-apps/anchors to v0.5.7
- Bump @better-apps/mentions to v0.8.3
- Bump @better-apps/query to v0.29.1
- Bump @better-apps/react to v0.29.1
- Bump better-apps to v0.29.1

## 0.12.1

Sat, 02 Jan 2027 08:34:38 GMT

### Patches

- Keeps loaded thread pages across edits and refreshes, and cancels drafts if showing a preview resets the viewer.
  (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.5.6
- Bump @better-apps/mentions to v0.8.2
- Bump @better-apps/query to v0.29.0
- Bump @better-apps/react to v0.29.0
- Bump better-apps to v0.29.0

## 0.12.0

Sat, 02 Jan 2027 05:59:18 GMT

### Minor changes

- Moves thread, count and mention views to commentsRepository.views. Generated mutation hooks and headless writes share
  optimistic changes and rollback. (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.5.5
- Bump @better-apps/mentions to v0.8.1
- Bump @better-apps/query to v0.28.0
- Bump @better-apps/react to v0.28.0
- Bump better-apps to v0.28.0

## 0.11.0

Sat, 02 Jan 2027 02:23:04 GMT

### Minor changes

- Expose typed comments endpoints and React hooks backed by the client’s shared query cache. (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.5.4
- Bump @better-apps/mentions to v0.8.0
- Bump @better-apps/query to v0.27.0
- Bump @better-apps/react to v0.27.0
- Bump better-apps to v0.27.0

### Patches

- Clear refused threads, filters and counts, and ignore older responses that could restore them. (ajcraswell@gmail.com)

## 0.10.2

Fri, 01 Jan 2027 13:52:11 GMT

### Patches

- Preserve live changes and other pending edits when the server rejects an optimistic update. (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.5.3
- Bump @better-apps/mentions to v0.7.2
- Bump @better-apps/react to v0.26.0
- Bump better-apps to v0.26.0

## 0.10.1

Wed, 30 Dec 2026 15:12:14 GMT

### Patches

- Bump @better-apps/anchors to v0.5.2
- Bump @better-apps/mentions to v0.7.1
- Bump @better-apps/react to v0.25.0
- Bump better-apps to v0.25.0

## 0.10.0

Wed, 30 Dec 2026 14:07:44 GMT

### Minor changes

- Lists have 20 items on a page by default and up to 100, so `getThread` returns the first 20 comments. A cursor that's
  broken, or from another list or order, always gets `INVALID_INPUT` (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.5.1
- Bump @better-apps/mentions to v0.7.0
- Bump @better-apps/react to v0.24.0
- Bump better-apps to v0.24.0

## 0.9.0

Wed, 30 Dec 2026 07:49:56 GMT

### Minor changes

- Needs Node.js 26.12 or later. Node.js 24 is no longer supported (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.5.0
- Bump @better-apps/mentions to v0.6.0
- Bump @better-apps/react to v0.23.0
- Bump better-apps to v0.23.0

## 0.8.0

Wed, 30 Dec 2026 07:20:30 GMT

### Minor changes

- A comment is plain `text`, with any JSON of your app's own in `body`, which `comments({ body })` checks with a schema.
  Formats are gone, and `comment.edited` and `comment.deleted` have `previousText` and `previousBody`. The tables are
  `btap_comments_thread` and `btap_comments_comment`. Run `better-apps generate` and migrate (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.4.10
- Bump @better-apps/mentions to v0.5.0
- Bump @better-apps/react to v0.22.0
- Bump better-apps to v0.22.0

## 0.7.1

Wed, 30 Dec 2026 00:14:45 GMT

### Patches

- Someone moderates comments, sees a public record's extra visibilities and finds people to mention only in the
  organization the record belongs to (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.4.9
- Bump @better-apps/mentions to v0.4.9
- Bump @better-apps/react to v0.21.0
- Bump better-apps to v0.21.0

## 0.7.0

Tue, 29 Dec 2026 09:31:51 GMT

### Minor changes

- Its events say which record they are about (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.4.8
- Bump @better-apps/mentions to v0.4.8
- Bump @better-apps/react to v0.20.0
- Bump better-apps to v0.20.0

## 0.6.1

Mon, 28 Dec 2026 10:32:58 GMT

### Patches

- Bump @better-apps/anchors to v0.4.7
- Bump @better-apps/mentions to v0.4.7
- Bump @better-apps/react to v0.19.0
- Bump better-apps to v0.19.0

## 0.6.0

Mon, 28 Dec 2026 05:17:52 GMT

### Minor changes

- Events about a thread or a comment say which organization they're about, so a feature with `onAny` hears them, without
  what a comment said before, and have an example. Those of a thread for some people, or on a record the app restricts,
  are restricted, and what's attached to such a thread or comment can tell (ajcraswell@gmail.com)

## 0.5.6

Mon, 28 Dec 2026 04:32:08 GMT

### Patches

- Bump @better-apps/anchors to v0.4.6
- Bump @better-apps/mentions to v0.4.6
- Bump @better-apps/react to v0.18.0
- Bump better-apps to v0.18.0

## 0.5.5

Mon, 28 Dec 2026 02:43:34 GMT

### Patches

- Checks the data of every event that it sends against the type that handlers get (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.4.5
- Bump @better-apps/mentions to v0.4.5
- Bump @better-apps/react to v0.17.0
- Bump better-apps to v0.17.0

## 0.5.4

Mon, 28 Dec 2026 01:31:42 GMT

### Patches

- Types the dates in `CommentsEventData` as text, which is how handlers get them (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.4.4
- Bump @better-apps/mentions to v0.4.4
- Bump @better-apps/react to v0.16.0
- Bump better-apps to v0.16.0

## 0.5.3

Sun, 27 Dec 2026 23:44:49 GMT

### Patches

- Bump @better-apps/anchors to v0.4.3
- Bump @better-apps/mentions to v0.4.3
- Bump @better-apps/react to v0.15.0
- Bump better-apps to v0.15.0

## 0.5.2

Sun, 27 Dec 2026 20:51:40 GMT

### Patches

- Bump @better-apps/anchors to v0.4.2
- Bump @better-apps/mentions to v0.4.2
- Bump @better-apps/react to v0.14.0
- Bump better-apps to v0.14.0

## 0.5.1

Sat, 26 Dec 2026 23:24:49 GMT

### Patches

- Bump @better-apps/anchors to v0.4.1
- Bump @better-apps/mentions to v0.4.1
- Bump @better-apps/react to v0.13.0
- Bump better-apps to v0.13.0

## 0.5.0

Sat, 26 Dec 2026 22:47:00 GMT

### Minor changes

- Every comments call has an address of its own, such as `GET /api/apps/comments/threads/:threadId`, listed in
  `@better-apps/comments/http` for the app's client. `createThread` takes its first comment as `comment`, `listThreads`
  takes `sort`, `hasAnchor` and `additionalFields`, and thread writes answer `{ thread }`. A thread has one `anchor` of
  `{ kind, value, version }`. New calls: `getComment`, `listComments`, `removeAnchor` and `suggestMentionsForNewThread`.
  An edit without a `format` keeps the comment's, and what's missing is `null` instead of `""`, such as the `orgId` of a
  record outside an organization. Answers name users without their email addresses. Two deletes of one comment that
  overlap count once. Too much in one call is `INVALID_INPUT` instead of `LIMIT_EXCEEDED` (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.4.0

## 0.4.3

Sat, 26 Dec 2026 19:46:20 GMT

### Patches

- Bump @better-apps/anchors to v0.3.12
- Bump @better-apps/mentions to v0.4.0
- Bump @better-apps/react to v0.12.0
- Bump better-apps to v0.12.0

## 0.4.2

Sat, 26 Dec 2026 14:40:57 GMT

### Patches

- Bump @better-apps/anchors to v0.3.11
- Bump @better-apps/mentions to v0.3.2
- Bump @better-apps/react to v0.11.0
- Bump better-apps to v0.11.0

## 0.4.1

Sat, 26 Dec 2026 11:09:16 GMT

### Patches

- Bump @better-apps/anchors to v0.3.10
- Bump @better-apps/mentions to v0.3.1
- Bump @better-apps/react to v0.10.3
- Bump better-apps to v0.10.3

## 0.4.0

Sat, 26 Dec 2026 08:40:38 GMT

### Minor changes

- Exports `ThreadOf` and `CommentOf`, the types of a thread and a comment as the hooks return them
  (ajcraswell@gmail.com)

## 0.3.13

Sat, 26 Dec 2026 00:31:45 GMT

### Patches

- Bump @better-apps/anchors to v0.3.9
- Bump @better-apps/mentions to v0.3.0
- Bump @better-apps/react to v0.10.0
- Bump better-apps to v0.10.0

## 0.3.12

Fri, 25 Dec 2026 23:08:24 GMT

### Patches

- Bump @better-apps/anchors to v0.3.8
- Bump @better-apps/mentions to v0.2.10
- Bump @better-apps/react to v0.9.0
- Bump better-apps to v0.9.0

## 0.3.11

Fri, 25 Dec 2026 20:09:10 GMT

### Patches

- Bump @better-apps/anchors to v0.3.7
- Bump @better-apps/mentions to v0.2.9
- Bump @better-apps/react to v0.8.3
- Bump better-apps to v0.8.3

## 0.3.10

Fri, 25 Dec 2026 18:35:36 GMT

### Patches

- Bump @better-apps/anchors to v0.3.6
- Bump @better-apps/mentions to v0.2.8
- Bump @better-apps/react to v0.8.2
- Bump better-apps to v0.8.2

## 0.3.9

Fri, 25 Dec 2026 10:55:20 GMT

### Patches

- Bump @better-apps/anchors to v0.3.5
- Bump @better-apps/mentions to v0.2.7
- Bump @better-apps/react to v0.8.0
- Bump better-apps to v0.8.0

## 0.3.8

Fri, 25 Dec 2026 04:16:49 GMT

### Patches

- Bump @better-apps/anchors to v0.3.4
- Bump @better-apps/mentions to v0.2.6
- Bump @better-apps/react to v0.7.0
- Bump better-apps to v0.7.0

## 0.3.7

Fri, 25 Dec 2026 00:59:35 GMT

### Patches

- Bump @better-apps/anchors to v0.3.3
- Bump @better-apps/mentions to v0.2.5
- Bump @better-apps/react to v0.6.0
- Bump better-apps to v0.6.0

## 0.3.6

Fri, 25 Dec 2026 00:48:13 GMT

### Patches

- Bump @better-apps/anchors to v0.3.2
- Bump @better-apps/mentions to v0.2.4
- Bump @better-apps/react to v0.5.0
- Bump better-apps to v0.5.0

## 0.3.5

Wed, 23 Dec 2026 11:28:51 GMT

### Patches

- Bump @better-apps/anchors to v0.3.1

## 0.3.4

Wed, 23 Dec 2026 10:58:14 GMT

### Patches

- Bump @better-apps/anchors to v0.3.0

## 0.3.3

Wed, 23 Dec 2026 10:36:15 GMT

### Patches

- Bump @better-apps/anchors to v0.2.0

## 0.3.2

Wed, 23 Dec 2026 07:41:55 GMT

### Patches

- Bump @better-apps/anchors to v0.1.4
- Bump @better-apps/mentions to v0.2.3
- Bump @better-apps/react to v0.4.0
- Bump better-apps to v0.4.0

## 0.3.1

Wed, 23 Dec 2026 04:55:44 GMT

### Patches

- Bump @better-apps/anchors to v0.1.3
- Bump @better-apps/mentions to v0.2.2
- Bump @better-apps/react to v0.3.0
- Bump better-apps to v0.3.0

## 0.3.0

Wed, 23 Dec 2026 04:01:16 GMT

### Minor changes

- Let people comment without an account. `canCommentWhenShared` says whether something shared on a record, such as a
  link, lets its visitor comment, as the person it was made for or as a guest who can type a name. `listThreads`,
  `getThread`, `useThreads` and `useThread` return a `viewer`, with who the caller's comments belong to and what they
  can do, and each comment says whether it's `mine`. Before hooks get the `request` and the `author`. `removePerson`
  erases someone who never had an account. The browser store empties itself when a read is for someone else than the
  last one, which `onReset` hears. Breaking: `commentThread` has two new columns, `createdByType` and `resolvedByType`,
  so run `better-apps generate`. Writes return comments as their writer may see them, and people only a share let in
  can't call `suggestMentions` (ajcraswell@gmail.com)

## 0.2.0

Tue, 22 Dec 2026 21:24:07 GMT

### Minor changes

- Share a thread and its comments with whoever their record is shared with, as the same person and with the same
  metadata, through the new `getShares`. It needs the version of `better-apps` that has it. A guest can't be a comment's
  author (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.1.2
- Bump @better-apps/mentions to v0.2.1
- Bump @better-apps/react to v0.2.0
- Bump better-apps to v0.2.0

## 0.1.3

Tue, 22 Dec 2026 21:13:43 GMT

### Patches

- Keep the mentions in a thread's comments listed when `moveSubject` moves it to another organization. They were missing
  from everyone's list (ajcraswell@gmail.com)
- Bump @better-apps/mentions to v0.2.0

## 0.1.2

Tue, 22 Dec 2026 21:06:01 GMT

### Patches

- Find a record's threads by index when counting, moving, removing or recounting them. These read every thread in the
  app, so counts on a page slowed down as comments grew. Both indexes on `commentThread` now start with the record. Run
  `better-apps generate` and create a migration to get them (ajcraswell@gmail.com)

## 0.1.1

Tue, 22 Dec 2026 11:57:16 GMT

### Patches

- Check access for server calls with `actor: null` and no request, as for a signed-out visitor. They skipped every
  check, so they could read and change any thread, staff threads included. For a trusted call, pass neither `actor` nor
  `request` (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.1.1
- Bump @better-apps/mentions to v0.1.1
- Bump @better-apps/react to v0.1.2
- Bump better-apps to v0.1.2

## 0.1.0

Thu, 12 Nov 2026 03:29:03 GMT

### Minor changes

- First release on npm (ajcraswell@gmail.com)
- Bump @better-apps/anchors to v0.1.0
- Bump @better-apps/mentions to v0.1.0
- Bump @better-apps/react to v0.1.0
- Bump better-apps to v0.1.0
