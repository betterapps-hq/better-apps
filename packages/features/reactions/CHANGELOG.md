# Change Log - @better-apps/reactions

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.9.2

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Bump @better-apps/query to v0.29.1
- Bump @better-apps/react to v0.29.1
- Bump better-apps to v0.29.1

## 0.9.1

Sat, 02 Jan 2027 08:34:38 GMT

### Patches

- Cancels a reaction when the viewer changes while the optimistic update is being shown. (ajcraswell@gmail.com)
- Bump @better-apps/query to v0.29.0
- Bump @better-apps/react to v0.29.0
- Bump better-apps to v0.29.0

## 0.9.0

Sat, 02 Jan 2027 05:59:18 GMT

### Minor changes

- Moves reaction views to reactionsRepository.views and settings to a generated query. Hooks and headless callers share
  batched reads and writes. (ajcraswell@gmail.com)
- Bump @better-apps/query to v0.28.0
- Bump @better-apps/react to v0.28.0
- Bump better-apps to v0.28.0

## 0.8.0

Sat, 02 Jan 2027 02:23:04 GMT

### Minor changes

- Expose typed reactions endpoints and React hooks backed by the client’s shared query cache. (ajcraswell@gmail.com)
- Bump @better-apps/query to v0.27.0
- Bump @better-apps/react to v0.27.0
- Bump better-apps to v0.27.0

### Patches

- Clear refused reactions and reactor lists while preserving results from successful batches. (ajcraswell@gmail.com)
- Reject a reaction load only when a request for one of its records fails. (ajcraswell@gmail.com)
- Show reaction errors only for the most recent toggle on the current record. (ajcraswell@gmail.com)

## 0.7.2

Fri, 01 Jan 2027 13:52:11 GMT

### Patches

- Bump @better-apps/react to v0.26.0
- Bump better-apps to v0.26.0

## 0.7.1

Wed, 30 Dec 2026 15:12:14 GMT

### Patches

- Bump @better-apps/react to v0.25.0
- Bump better-apps to v0.25.0

## 0.7.0

Wed, 30 Dec 2026 14:07:44 GMT

### Minor changes

- A page of the people who reacted can have up to 100. A broken cursor always gets `INVALID_INPUT`
  (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.24.0
- Bump better-apps to v0.24.0

### Patches

- Removes or moves up to 100 reactions in each delivery on every database, in fewer queries (ajcraswell@gmail.com)

## 0.6.0

Wed, 30 Dec 2026 07:49:56 GMT

### Minor changes

- Needs Node.js 26.12 or later. Node.js 24 is no longer supported (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.23.0
- Bump better-apps to v0.23.0

## 0.5.0

Wed, 30 Dec 2026 07:20:30 GMT

### Minor changes

- The tables are named after the feature, such as `btap_reactions_reaction`, and ids can have up to 150 characters. Run
  `better-apps generate` and migrate (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.22.0
- Bump better-apps to v0.22.0

## 0.4.1

Wed, 30 Dec 2026 00:14:45 GMT

### Patches

- Someone removes other people's reactions only from records of the organization they're acting in
  (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.21.0
- Bump better-apps to v0.21.0

## 0.4.0

Tue, 29 Dec 2026 09:31:51 GMT

### Minor changes

- Its events say which record they are about (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.20.0
- Bump better-apps to v0.20.0

## 0.3.1

Mon, 28 Dec 2026 10:32:58 GMT

### Patches

- Bump @better-apps/react to v0.19.0
- Bump better-apps to v0.19.0

## 0.3.0

Mon, 28 Dec 2026 05:17:52 GMT

### Minor changes

- `reaction.added` and `reaction.removed` say which organization they're about, so a feature with `onAny` hears them,
  and have an example. Reactions on a restricted record, where only moderators see who reacted, or that went with their
  record or person are restricted (ajcraswell@gmail.com)

## 0.2.6

Mon, 28 Dec 2026 04:32:08 GMT

### Patches

- Bump @better-apps/react to v0.18.0
- Bump better-apps to v0.18.0

## 0.2.5

Mon, 28 Dec 2026 02:43:34 GMT

### Patches

- Checks the data of every event that it sends against the type that handlers get (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.17.0
- Bump better-apps to v0.17.0

## 0.2.4

Mon, 28 Dec 2026 01:31:42 GMT

### Patches

- Bump @better-apps/react to v0.16.0
- Bump better-apps to v0.16.0

## 0.2.3

Sun, 27 Dec 2026 23:44:49 GMT

### Patches

- Bump @better-apps/react to v0.15.0
- Bump better-apps to v0.15.0

## 0.2.2

Sun, 27 Dec 2026 20:51:40 GMT

### Patches

- Bump @better-apps/react to v0.14.0
- Bump better-apps to v0.14.0

## 0.2.1

Sat, 26 Dec 2026 23:24:49 GMT

### Patches

- Bump @better-apps/react to v0.13.0
- Bump better-apps to v0.13.0

## 0.2.0

Sat, 26 Dec 2026 20:08:09 GMT

### Minor changes

- Each call answers at its own address, such as
  `PUT /api/apps/reactions/subjects/invoice/inv-1/reactions/👍/reactors/me`, listed in `@better-apps/reactions/http` for
  the app's client. `listReactions` answers `{ reactions }`, with `null` for a record the caller can't see. Moderators
  remove reactions with `removeReactions`, `removeEmojiReactions`, `removeUserReactions` or `removeReaction`. Who
  reacted is named without an email address (ajcraswell@gmail.com)

## 0.1.16

Sat, 26 Dec 2026 19:46:20 GMT

### Patches

- Bump @better-apps/react to v0.12.0
- Bump better-apps to v0.12.0

## 0.1.15

Sat, 26 Dec 2026 14:40:57 GMT

### Patches

- Bump @better-apps/react to v0.11.0
- Bump better-apps to v0.11.0

## 0.1.14

Sat, 26 Dec 2026 11:09:16 GMT

### Patches

- Bump @better-apps/react to v0.10.3
- Bump better-apps to v0.10.3

## 0.1.13

Sat, 26 Dec 2026 00:31:45 GMT

### Patches

- Types the events it listens to (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.10.0
- Bump better-apps to v0.10.0

## 0.1.12

Fri, 25 Dec 2026 23:08:24 GMT

### Patches

- Bump @better-apps/react to v0.9.0
- Bump better-apps to v0.9.0

## 0.1.11

Fri, 25 Dec 2026 20:09:10 GMT

### Patches

- Bump @better-apps/react to v0.8.3
- Bump better-apps to v0.8.3

## 0.1.10

Fri, 25 Dec 2026 18:35:36 GMT

### Patches

- Bump @better-apps/react to v0.8.2
- Bump better-apps to v0.8.2

## 0.1.9

Fri, 25 Dec 2026 10:55:20 GMT

### Patches

- Bump @better-apps/react to v0.8.0
- Bump better-apps to v0.8.0

## 0.1.8

Fri, 25 Dec 2026 04:16:49 GMT

### Patches

- Bump @better-apps/react to v0.7.0
- Bump better-apps to v0.7.0

## 0.1.7

Fri, 25 Dec 2026 00:59:35 GMT

### Patches

- Bump @better-apps/react to v0.6.0
- Bump better-apps to v0.6.0

## 0.1.6

Fri, 25 Dec 2026 00:48:13 GMT

### Patches

- Bump @better-apps/react to v0.5.0
- Bump better-apps to v0.5.0

## 0.1.5

Wed, 23 Dec 2026 07:41:55 GMT

### Patches

- Bump @better-apps/react to v0.4.0
- Bump better-apps to v0.4.0

## 0.1.4

Wed, 23 Dec 2026 04:55:44 GMT

### Patches

- Bump @better-apps/react to v0.3.0
- Bump better-apps to v0.3.0

## 0.1.3

Tue, 22 Dec 2026 21:24:07 GMT

### Patches

- Bump @better-apps/react to v0.2.0
- Bump better-apps to v0.2.0

## 0.1.2

Tue, 22 Dec 2026 21:06:01 GMT

### Patches

- Save moves and deletions of comments' threads on MySQL. Their `reactionMove` ids were longer than the 36 characters a
  MySQL `id` column holds, so each one failed. The id is now the thread's own (ajcraswell@gmail.com)

## 0.1.1

Tue, 22 Dec 2026 11:57:16 GMT

### Patches

- Check access for server calls with `actor: null` and no request, as for a signed-out visitor. They skipped every
  check, so they could read and remove reactions on any record. For a trusted call, pass neither `actor` nor `request`
  (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.1.2
- Bump better-apps to v0.1.2

## 0.1.0

Thu, 12 Nov 2026 03:29:03 GMT

### Minor changes

- First release on npm (ajcraswell@gmail.com)
- Bump @better-apps/react to v0.1.0
- Bump better-apps to v0.1.0
