# Change Log - better-apps

<!-- This log was last generated on Tue, 22 Dec 2026 11:57:16 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.1.2

Tue, 22 Dec 2026 11:57:16 GMT

### Patches

- Treat `app.api` calls with `actor: null` and no request as a signed-out visitor's. Features took them for trusted
  server code and skipped every access check. A call is trusted only when it passes neither `actor` nor `request`, with
  or without an `author`, and action handlers read that from the new `trusted` field on their context
  (ajcraswell@gmail.com)

## 0.1.0

Thu, 12 Nov 2026 03:29:03 GMT

### Minor changes

- First release on npm (ajcraswell@gmail.com)
