# Change Log - @better-apps/anchors

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.5.7

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Bump better-apps to v0.29.1

## 0.5.6

Sat, 02 Jan 2027 08:34:38 GMT

### Patches

- Bump better-apps to v0.29.0

## 0.5.5

Sat, 02 Jan 2027 05:59:18 GMT

### Patches

- Bump better-apps to v0.28.0

## 0.5.4

Sat, 02 Jan 2027 02:23:04 GMT

### Patches

- Bundle public entry points as ES modules with shared chunks and TypeScript declarations. (ajcraswell@gmail.com)
- Bump better-apps to v0.27.0

## 0.5.3

Fri, 01 Jan 2027 13:52:11 GMT

### Patches

- Bump better-apps to v0.26.0

## 0.5.2

Wed, 30 Dec 2026 15:12:14 GMT

### Patches

- Bump better-apps to v0.25.0

## 0.5.1

Wed, 30 Dec 2026 14:07:44 GMT

### Patches

- Bump better-apps to v0.24.0

## 0.5.0

Wed, 30 Dec 2026 07:49:56 GMT

### Minor changes

- Needs Node.js 26.12 or later. Node.js 24 is no longer supported (ajcraswell@gmail.com)
- Bump better-apps to v0.23.0

## 0.4.10

Wed, 30 Dec 2026 07:20:30 GMT

### Patches

- Bump better-apps to v0.22.0

## 0.4.9

Wed, 30 Dec 2026 00:14:45 GMT

### Patches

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

Sat, 26 Dec 2026 22:47:00 GMT

### Minor changes

- `resolveAnchor` and `useAnchorPosition` take a record with one `anchor` of `{ kind, value, version }`, or `null`
  without one, as comments answer it. Its type is `Anchor` (ajcraswell@gmail.com)

## 0.3.12

Sat, 26 Dec 2026 19:46:20 GMT

### Patches

- Bump better-apps to v0.12.0

## 0.3.11

Sat, 26 Dec 2026 14:40:57 GMT

### Patches

- Bump better-apps to v0.11.0

## 0.3.10

Sat, 26 Dec 2026 11:09:16 GMT

### Patches

- Bump better-apps to v0.10.3

## 0.3.9

Sat, 26 Dec 2026 00:31:45 GMT

### Patches

- Bump better-apps to v0.10.0

## 0.3.8

Fri, 25 Dec 2026 23:08:24 GMT

### Patches

- Bump better-apps to v0.9.0

## 0.3.7

Fri, 25 Dec 2026 20:09:10 GMT

### Patches

- Bump better-apps to v0.8.3

## 0.3.6

Fri, 25 Dec 2026 18:35:36 GMT

### Patches

- Bump better-apps to v0.8.2

## 0.3.5

Fri, 25 Dec 2026 10:55:20 GMT

### Patches

- Bump better-apps to v0.8.0

## 0.3.4

Fri, 25 Dec 2026 04:16:49 GMT

### Patches

- Bump better-apps to v0.7.0

## 0.3.3

Fri, 25 Dec 2026 00:59:35 GMT

### Patches

- Bump better-apps to v0.6.0

## 0.3.2

Fri, 25 Dec 2026 00:48:13 GMT

### Patches

- Bump better-apps to v0.5.0

## 0.3.1

Wed, 23 Dec 2026 11:28:51 GMT

### Patches

- Leave ids that React's `useId` makes, such as `_r_1_`, out of new anchors. React numbers them as components mount, so
  a pin could land on another element for the next viewer. Stored anchors resolve as before (ajcraswell@gmail.com)

## 0.3.0

Wed, 23 Dec 2026 10:58:14 GMT

### Minor changes

- Pin to selected words with the `text` anchor kind, name the root element itself with `:scope`, follow a root element
  that mounts later with `useElement`, and render `useAnchorPosition` again only when the position changes
  (ajcraswell@gmail.com)

## 0.2.0

Wed, 23 Dec 2026 10:36:15 GMT

### Minor changes

- Pin only by ids, by data attributes that name an element (`data-id`, `data-testid` and those ending in `-id`) and by
  the ones an app lists in `attributes`. One that holds state, such as `data-status`, could put a pin on another element
  for the next viewer. Stored anchors resolve as before (ajcraswell@gmail.com)

## 0.1.4

Wed, 23 Dec 2026 07:41:55 GMT

### Patches

- Bump better-apps to v0.4.0

## 0.1.3

Wed, 23 Dec 2026 04:55:44 GMT

### Patches

- Bump better-apps to v0.3.0

## 0.1.2

Tue, 22 Dec 2026 21:24:07 GMT

### Patches

- Bump better-apps to v0.2.0

## 0.1.1

Tue, 22 Dec 2026 11:57:16 GMT

### Patches

- Bump better-apps to v0.1.2

## 0.1.0

Thu, 12 Nov 2026 03:29:03 GMT

### Minor changes

- First release on npm (ajcraswell@gmail.com)
- Bump better-apps to v0.1.0
