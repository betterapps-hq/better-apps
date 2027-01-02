# Change Log - better-apps

<!-- This log was last generated on Sat, 02 Jan 2027 10:12:19 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.29.1

Sat, 02 Jan 2027 10:12:19 GMT

### Patches

- Prevents a worker that lost its event lease from deleting the event, publishing deferred events or overwriting the
  next worker's retry. (ajcraswell@gmail.com)
- Bump @better-apps/core to v0.29.1

## 0.29.0

Sat, 02 Jan 2027 08:34:38 GMT

### Minor changes

- Adds versioned feature migrations to managed deployments. Deployments can now apply the SQL for enabled features while
  keeping app migrations separate. (ajcraswell@gmail.com)
- Bump @better-apps/core to v0.29.0

## 0.28.0

Sat, 02 Jan 2027 05:59:18 GMT

### Minor changes

- Share stable resource naming and external database plans across deployment providers. (ajcraswell@gmail.com)
- Bump @better-apps/core to v0.28.0

## 0.27.0

Sat, 02 Jan 2027 02:23:04 GMT

### Minor changes

- Expose BetterAppsError through better-apps/errors so browser code can share the error class without loading the
  server. (ajcraswell@gmail.com)
- Move shared queries and record batching into @better-apps/query. Remove createSubjectLoader and createQueryStore from
  better-apps/client. (ajcraswell@gmail.com)
- Bump @better-apps/core to v0.27.0

## 0.26.1

Fri, 01 Jan 2027 14:32:21 GMT

### Patches

- Bump @better-apps/core to v0.26.1

## 0.26.0

Fri, 01 Jan 2027 13:52:11 GMT

### Minor changes

- Plan managed services from enabled features and bind them through a deployment provider. (ajcraswell@gmail.com)
- Add a shared database adapter factory, reusable adapter tests and support for Kysely, Prisma and in-memory databases.
  (ajcraswell@gmail.com)
- Select a managed database engine and adapter from the deployment provider or supply an external database factory.
  (ajcraswell@gmail.com)
- Add accessKey to clear related cached queries when access is denied. Scheduling now clears previously displayed dates
  and searches together. (ajcraswell@gmail.com)
- Expose parseQueryKey to recover serialized filters and notify subscribers once when invalidating cached reads.
  (ajcraswell@gmail.com)
- Expose refusalStatus to identify access refusals by HTTP status or app error code. (ajcraswell@gmail.com)
- Add a shared query store for feature clients. Page requests during a refresh now use the updated cursor.
  (ajcraswell@gmail.com)
- Pass the refused query name and status to accessKey and let errorFor supply the error for a related visible read.
  (ajcraswell@gmail.com)
- Bump @better-apps/core to v0.26.0

## 0.25.0

Wed, 30 Dec 2026 15:12:14 GMT

### Minor changes

- Adds `telemetry`, which shows an app how long calls, queries and events take and which fail, in the monitoring it
  already uses. Turn it on with `openTelemetry({ trace, metrics })`, or on Cloudflare with `workersTracing(tracing)`.
  Features can record work of their own with `measure` (ajcraswell@gmail.com)

## 0.24.0

Wed, 30 Dec 2026 14:07:44 GMT

### Minor changes

- A database adapter says how many queries one request can make, in `limits.queriesPerRequest`. Only an app on such a
  database, as Cloudflare D1, has its work split up to stay below that. A feature's event handlers and scheduled work
  get `canStart`, which says whether there's room for more (ajcraswell@gmail.com)
- Adds `readPage`, which reads a page of a feature's list and always fills it, also when some of the rows are hidden
  from the caller, and `pageCursor` for other lists. Pages have 20 items by default and at most 100, as `pageSize` and
  `largestPage` say (ajcraswell@gmail.com)

## 0.23.0

Wed, 30 Dec 2026 07:49:56 GMT

### Minor changes

- Needs Node.js 26.12 or later. Node.js 24 is no longer supported (ajcraswell@gmail.com)

## 0.22.0

Wed, 30 Dec 2026 07:20:30 GMT

### Minor changes

- Every table is named after its feature, such as `btap_comments_thread`, and the outbox is `btap_event`. Features read
  and write a table as `comments.thread`, and `usePlural`, a table's `modelName` and an identity's `userTable` are gone.
  Run `better-apps generate` and migrate (ajcraswell@gmail.com)

## 0.21.0

Wed, 30 Dec 2026 00:14:45 GMT

### Minor changes

- `isOrgAdmin` says whether someone has the `owner` or `admin` role, and `isInOwningOrg` whether they're acting in the
  organization a record belongs to. `hideQueryValues` takes the saved values out of a failed query's error, which the
  app does before `onError` hears of one (ajcraswell@gmail.com)

## 0.20.0

Tue, 29 Dec 2026 09:31:51 GMT

### Minor changes

- An event can say which records it is about with `getSubjects`, and `onAny` gets them as `subjects`
  (ajcraswell@gmail.com)

## 0.19.0

Mon, 28 Dec 2026 10:32:58 GMT

### Minor changes

- A feature's own first write can decide in `batchWith`: with no `queries` it saves nothing when that changes no row,
  and what the feature emitted goes with it (ajcraswell@gmail.com)

## 0.18.0

Mon, 28 Dec 2026 04:32:08 GMT

### Minor changes

- Adds `waitUntil` to the context of actions and event handlers, for work that goes on after them. A failure of it goes
  to `onError` (ajcraswell@gmail.com)
- Adds `onAny`, with which a feature hears the events of every feature and of the app that say which organization
  they're about. `defineEvent` takes `getOrgId` for that, with `isRestricted`, `omit` and an `example`, and an action
  lists these events in `context.eventTypes`. A subject type can say with `isRestricted` that only some people see a
  record (ajcraswell@gmail.com)
- Adds `scheduled`, a feature's own work in each `app.deliverEvents()`, such as retries. An app that calls it right
  after a transaction of its own passes `scheduled: false` (ajcraswell@gmail.com)
- Lets a route and an action share an address when each takes another method (ajcraswell@gmail.com)

### Patches

- Hands an event to every handler, also after one that fails, and reports each failure (ajcraswell@gmail.com)

## 0.17.0

Mon, 28 Dec 2026 02:43:34 GMT

### Minor changes

- Adds `setupFeature`, which lists the events that a feature emits, so its `emit` takes only those, each with its own
  data. A feature that emits events now needs it: `emit` takes no events without it. Replaces `AppEventContext` with
  `EventContext<typeof events>` (ajcraswell@gmail.com)

## 0.16.0

Mon, 28 Dec 2026 01:31:42 GMT

### Minor changes

- Types the dates in `app.$Infer.Events` as the text they arrive as, and adds `ReceivedEventData`, which gives a
  feature's handlers that type from the events it declares (ajcraswell@gmail.com)

### Patches

- Types a value that's JSON already, such as an event's `JsonValue` payload, as itself. It was `never`
  (ajcraswell@gmail.com)

## 0.15.0

Sun, 27 Dec 2026 23:44:49 GMT

### Minor changes

- Lets an app send its own events without a feature: declare them in `events` and send one with `app.emit`, which saves
  it together with the app's own writes in `batch` or in its transaction `tx`. The app listens to its own and its
  features' events with `on`. Every app gets the `betterAppsEvent` table, so run `better-apps generate` when yours
  doesn't have it (ajcraswell@gmail.com)

## 0.14.0

Sun, 27 Dec 2026 20:51:40 GMT

### Minor changes

- Lets a feature give each issue of an error a `reason`, for code to act on, and send a `null` in an address with the
  query kind `nullable` (ajcraswell@gmail.com)

## 0.13.0

Sat, 26 Dec 2026 23:24:49 GMT

### Minor changes

- Every action that isn't `serverOnly` needs a method and path in its feature's `http`, or creating the app fails. The
  default `POST /{action}` is gone. A client without a feature's `http` throws an error that says which one to pass
  (ajcraswell@gmail.com)

## 0.12.0

Sat, 26 Dec 2026 19:46:20 GMT

### Minor changes

- A feature answers at its id in kebab-case, a call can answer at the feature's own address with the path `/`, a header
  can carry a field as JSON, and an error's `retryAfter` is sent as `Retry-After`. Input that a call reads from its
  address gets 400 in a body, and the other way round. For features' own clients, `better-apps/client` has
  `untilRemoved` and `splitForAddress` (ajcraswell@gmail.com)
- `lookupProfiles` looks up the names and pictures of users for an answer that names them, as `UserProfile`, without
  their email addresses (ajcraswell@gmail.com)

## 0.11.0

Sat, 26 Dec 2026 14:40:57 GMT

### Minor changes

- Routes can say what they take and answer in `docs`, and a `PUT` or `PATCH` can leave out an empty body
  (ajcraswell@gmail.com)

## 0.10.3

Sat, 26 Dec 2026 11:09:16 GMT

### Patches

- A `where` on another row takes `isMany: false` for when few of them match, so they're found first
  (ajcraswell@gmail.com)

## 0.10.0

Sat, 26 Dec 2026 00:31:45 GMT

### Minor changes

- `EventHandlers` types the data of the events a feature listens to, and a tuple, such as the start and end of a range,
  keeps its length in the browser (ajcraswell@gmail.com)

## 0.9.0

Fri, 25 Dec 2026 23:08:24 GMT

### Minor changes

- A `where` on rows that point to this one takes `isMany` for when very many of them can match, so each row is checked
  for one instead of finding all of them first (ajcraswell@gmail.com)

## 0.8.3

Fri, 25 Dec 2026 20:09:10 GMT

### Patches

- The client sends a call's query in browsers without `URLSearchParams.size` (ajcraswell@gmail.com)

## 0.8.2

Fri, 25 Dec 2026 18:35:36 GMT

### Patches

- Let other requests in while many events are delivered, such as on a Node server with SQLite (ajcraswell@gmail.com)

## 0.8.0

Fri, 25 Dec 2026 10:55:20 GMT

### Minor changes

- A database `where` can have several lists of conditions with `anyOf`, of which at least one has to match
  (ajcraswell@gmail.com)

## 0.7.0

Fri, 25 Dec 2026 04:16:49 GMT

### Minor changes

- `findMany` takes `distinct`, which keeps the first row for each value of a field (ajcraswell@gmail.com)

## 0.6.0

Fri, 25 Dec 2026 00:59:35 GMT

### Minor changes

- A database `where` can compare a value inside a `json` field with `path`, and another row with `matches`. `findMany`
  takes `matchAny`, for rows that match in any of several ways (ajcraswell@gmail.com)

## 0.5.0

Fri, 25 Dec 2026 00:48:13 GMT

### Minor changes

- Features can give each action its own method and path with `http`, such as `GET /events/:eventId`, so their calls are
  a RESTful API. The client takes the same list. Actions without one keep `POST /{action}` (ajcraswell@gmail.com)

## 0.4.0

Wed, 23 Dec 2026 07:41:55 GMT

### Minor changes

- Let an action report an error it recovered from to the app's `onError`, with `reportError(error)`
  (ajcraswell@gmail.com)

## 0.3.0

Wed, 23 Dec 2026 04:55:44 GMT

### Minor changes

- Add an optional `listMembers` to identity adapters, which lists an organization's members who have a role, and let an
  event name nobody with `emit(type, data, { author: null })` (ajcraswell@gmail.com)

## 0.2.0

Tue, 22 Dec 2026 21:24:07 GMT

### Minor changes

- Say who's visiting a record without an account. `subjects.getVisitor` and `getVisitors` return what was shared with
  someone and who their writes belong to: a user, a person a share was made for, or a guest, whose id comes from the
  cookie `guestCookie` writes. Breaking: a feature's `grants` now returns lists of shares from `getShares` instead of
  yes or no from `canViewMany`, and is asked once for each signed-in user, and `Author` has a new `guest` type. `emit`
  takes an `author`, users can have `emailVerified`, and actors can be `anonymous` (ajcraswell@gmail.com)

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
