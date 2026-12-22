# Change Log - @better-apps/comments

<!-- This log was last generated on Tue, 22 Dec 2026 21:24:07 GMT and should not be manually modified. -->

<!-- Start content -->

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
