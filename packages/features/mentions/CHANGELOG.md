# Change Log - @better-apps/mentions

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.8.3

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Bump @better-apps/query to v0.29.1
- Bump better-apps to v0.29.1
- Bump @better-apps/react to v0.29.1

## 0.8.2

Sat, 02 Jan 2027 08:34:38 GMT

### Patches

- Bump @better-apps/query to v0.29.0
- Bump better-apps to v0.29.0
- Bump @better-apps/react to v0.29.0

## 0.8.1

Sat, 02 Jan 2027 05:59:18 GMT

### Patches

- Defines mention pagination with the shared repository builder. (ajcraswell@gmail.com)
- Bump @better-apps/query to v0.28.0
- Bump better-apps to v0.28.0
- Bump @better-apps/react to v0.28.0

## 0.8.0

Sat, 02 Jan 2027 02:23:04 GMT

### Minor changes

- Expose typed mentions endpoints and React hooks backed by the client’s shared query cache. (ajcraswell@gmail.com)
- Bump @better-apps/query to v0.27.0
- Bump better-apps to v0.27.0
- Bump @better-apps/react to v0.27.0

## 0.7.2

Fri, 01 Jan 2027 13:52:11 GMT

### Patches

- Bump better-apps to v0.26.0

## 0.7.1

Wed, 30 Dec 2026 15:12:14 GMT

### Patches

- Bump better-apps to v0.25.0

## 0.7.0

Wed, 30 Dec 2026 14:07:44 GMT

### Minor changes

- A page of mentions is full when there are enough that the user can see, also when others are hidden, and can have up
  to 100. A broken cursor always gets `INVALID_INPUT` (ajcraswell@gmail.com)
- Bump better-apps to v0.24.0

## 0.6.0

Wed, 30 Dec 2026 07:49:56 GMT

### Minor changes

- Needs Node.js 26.12 or later. Node.js 24 is no longer supported (ajcraswell@gmail.com)
- Bump better-apps to v0.23.0

## 0.5.0

Wed, 30 Dec 2026 07:20:30 GMT

### Minor changes

- The table is `btap_mentions_mention`, and ids can have up to 150 characters. Run `better-apps generate` and migrate
  (ajcraswell@gmail.com)
- Bump better-apps to v0.22.0

## 0.4.9

Wed, 30 Dec 2026 00:14:45 GMT

### Patches

- `findUsers` finds someone by their email address only when it's typed in full, so nobody can work out an address from
  the suggestions (ajcraswell@gmail.com)
- Bump better-apps to v0.21.0

## 0.4.8

Tue, 29 Dec 2026 09:31:51 GMT

### Patches

- Bump better-apps to v0.20.0

## 0.4.7

Mon, 28 Dec 2026 10:32:58 GMT

### Patches

- Bump better-apps to v0.19.0

## 0.4.6

Mon, 28 Dec 2026 04:32:08 GMT

### Patches

- Bump better-apps to v0.18.0

## 0.4.5

Mon, 28 Dec 2026 02:43:34 GMT

### Patches

- Bump better-apps to v0.17.0

## 0.4.4

Mon, 28 Dec 2026 01:31:42 GMT

### Patches

- Bump better-apps to v0.16.0

## 0.4.3

Sun, 27 Dec 2026 23:44:49 GMT

### Patches

- Bump better-apps to v0.15.0

## 0.4.2

Sun, 27 Dec 2026 20:51:40 GMT

### Patches

- Bump better-apps to v0.14.0

## 0.4.1

Sat, 26 Dec 2026 23:24:49 GMT

### Patches

- Bump better-apps to v0.13.0

## 0.4.0

Sat, 26 Dec 2026 19:46:20 GMT

### Minor changes

- `listMentions` answers at `GET /api/apps/mentions`, with its address in `@better-apps/mentions/http` for the app's
  client. Mentions outside an organization have `orgId: null`. Mentions and suggestions name users without their email
  addresses (ajcraswell@gmail.com)
- Bump better-apps to v0.12.0

## 0.3.2

Sat, 26 Dec 2026 14:40:57 GMT

### Patches

- Bump better-apps to v0.11.0

## 0.3.1

Sat, 26 Dec 2026 11:09:16 GMT

### Patches

- Bump better-apps to v0.10.3

## 0.3.0

Sat, 26 Dec 2026 00:31:45 GMT

### Minor changes

- `MentionHandlers` types the data of the events a mention source reads (ajcraswell@gmail.com)
- Bump better-apps to v0.10.0

## 0.2.10

Fri, 25 Dec 2026 23:08:24 GMT

### Patches

- Bump better-apps to v0.9.0

## 0.2.9

Fri, 25 Dec 2026 20:09:10 GMT

### Patches

- Bump better-apps to v0.8.3

## 0.2.8

Fri, 25 Dec 2026 18:35:36 GMT

### Patches

- Bump better-apps to v0.8.2

## 0.2.7

Fri, 25 Dec 2026 10:55:20 GMT

### Patches

- Bump better-apps to v0.8.0

## 0.2.6

Fri, 25 Dec 2026 04:16:49 GMT

### Patches

- Bump better-apps to v0.7.0

## 0.2.5

Fri, 25 Dec 2026 00:59:35 GMT

### Patches

- Bump better-apps to v0.6.0

## 0.2.4

Fri, 25 Dec 2026 00:48:13 GMT

### Patches

- Bump better-apps to v0.5.0

## 0.2.3

Wed, 23 Dec 2026 07:41:55 GMT

### Patches

- Bump better-apps to v0.4.0

## 0.2.2

Wed, 23 Dec 2026 04:55:44 GMT

### Patches

- Bump better-apps to v0.3.0

## 0.2.1

Tue, 22 Dec 2026 21:24:07 GMT

### Patches

- Bump better-apps to v0.2.0

## 0.2.0

Tue, 22 Dec 2026 21:13:43 GMT

### Minor changes

- Keep mentions with records that move to another organization. Sources report moves with `move` and `moveGroups`, and
  no longer pass `orgId` when they `add` a mention, since mentions asks the record's subject type. An index on
  `authorId` makes removing a user's mentions fast, so run `better-apps generate` to add it (ajcraswell@gmail.com)

## 0.1.1

Tue, 22 Dec 2026 11:57:16 GMT

### Patches

- Bump better-apps to v0.1.2

## 0.1.0

Thu, 12 Nov 2026 03:29:03 GMT

### Minor changes

- First release on npm (ajcraswell@gmail.com)
- Bump better-apps to v0.1.0
