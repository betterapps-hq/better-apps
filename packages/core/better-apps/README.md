# better-apps

App features, such as comments, audit history and approval flows, that bring their own database tables, server actions
and events. Better Apps runs them for any framework and any auth provider:
[`@better-apps/cli`](../../tooling/cli/README.md) generates the features' Drizzle schema, the way Better Auth does for
its plugins, and `createBetterApps` serves their actions over HTTP and to your server code. Apps don't need Better Auth
to use it.

See [database adapters](../core/README.md) for the available drivers and how to load related rows. The CLI generates
Drizzle schemas.

## Usage

```ts
import { drizzleAdapter } from "@better-apps/database-drizzle"
import { createBetterApps, defineEvent, localIdentity, setupFeature } from "better-apps"
import { z } from "zod"

const { defineAction, defineFeature } = setupFeature({
  events: { "note.added": defineEvent<{ noteId: string }>() }
})

const notes = defineFeature({
  id: "notes",
  schema: { note: { fields: { text: { type: "string" }, authorId: { type: "string", required: false } } } },
  http: { add: { method: "POST", path: "/" } },
  actions: {
    add: defineAction({
      input: z.object({ text: z.string().min(1) }),
      handler: async ({ input, db, author, emit }) => {
        const id = crypto.randomUUID()
        emit("note.added", { noteId: id })
        const authorId = author?.type === "user" ? author.userId : null
        const [note] = await db.batch([
          { type: "create", model: "notes.note", data: { id, text: input.text, authorId } }
        ])
        return note
      }
    })
  }
})

export const app = createBetterApps({
  database: drizzleAdapter(db, { provider: "sqlite" }),
  identity: localIdentity(),
  features: [notes]
})
```

Serve `app.handler` from your server, such as a Cloudflare Worker:

```ts
export default {
  fetch: (request, env, ctx) => app.handler(request, ctx),
  scheduled: (event, env, ctx) => ctx.waitUntil(app.deliverEvents({ waitUntil: (promise) => ctx.waitUntil(promise) }))
}
```

Server code calls the same actions through `app.api`, typed per feature:

```ts
await app.api.notes.add({ text: "Imported" }, { author: { type: "system", name: "Importer" }, silent: true })
```

The options say who a call is for. See [Trusted calls](#trusted-calls).

Run `better-apps generate` from `@better-apps/cli` to write the schema file that `drizzle-kit` reads. Test features with
[`@better-apps/testing`](../../tooling/testing/README.md).

## Features

`defineFeature` declares a feature:

- `id` names it in `app.api` and in the handler's URLs. It can't be `app`, which the app's own events are under.
- `schema` declares its tables in Better Auth's plugin schema format: field types, `required`, `unique`, `index`,
  `references`, `defaultValue`, table indexes and a custom `fieldName`. The types are forked from Better Auth, so Better
  Apps doesn't depend on it. [Tables](#tables) says what they're called in the database.
- `actions` are server functions, declared with `defineAction`. An optional Standard Schema, such as a zod, Valibot or
  ArkType schema, checks the input. `serverOnly` actions are only reachable through `app.api`.
- `http` gives each action that browsers can call its method and path, such as `GET /events/:eventId`. See
  [RESTful calls](#restful-calls).
- `on` handles other features' events, keyed by the emitting feature's id and the event type, so features never import
  each other.
- `onAny` hears the events of every feature and of the app that say which organization they're about. See
  [Hearing every event](#hearing-every-event).
- `scheduled` does the feature's own due work, such as retries. See [Scheduled work](#scheduled-work).
- `subjects` declares subject types for the feature's own records, so other features can attach to them, and
  `usesSubjects` lists the subject types it needs.
- `routes` are public pages and endpoints outside the actions' addresses, such as a short link's redirect. See
  [Routes](#routes).
- `grants` says what's shared through a request, such as with a link its sender opened. See
  [Access grants](#access-grants).

A feature that emits events starts with `setupFeature` instead. See [Emitting](#emitting).

An action's handler receives its checked `input`, the `db` adapter, the `actor`, the `author`, the `identity` adapter,
`subjects`, `now`, `silent`, `source` (`http` or `api`), the `request`, `trusted`, `emit`, `reportError`, `waitUntil`,
[`measure`](docs/telemetry.md#in-a-feature) and `eventTypes`.

- `reportError(error)` sends an error the action recovered from to the app's `onError`, such as one of many items that
  failed while the rest went through.
- `waitUntil(promise)` keeps work running after the call returns, such as a request to a slow server. A failure goes to
  `onError` with the feature and action. It's `undefined` when the platform, or the server code that makes the call,
  gave no `waitUntil`, so the action knows to wait for the work itself.
- `eventTypes` lists the events that say [which organization they're about](#which-organization-an-event-is-about), as
  `{ feature, type, example }`, such as for a page where people choose some.

## Trusted calls

Features check the access of whoever a call is for. Server code says who that is:

- `actor` names the user, and `request` acts as the user signed in to it.
- `actor: null` is a signed-out visitor, and so is a request nobody is signed in to. Pass
  `{ actor: session?.actor ?? null }` for a visitor who may not be signed in.
- A call that passes neither is trusted, such as an import or a scheduled job, so it skips access checks.
  `actor: undefined` is the same as passing none, so don't pass an actor that may be `undefined`.
- `author` says who wrote something, not who's asking. A call that passes only an `author` is trusted.

An action's handler reads the answer from `trusted`, which is always `false` over HTTP.

## Subjects

Features attach things to records the app owns, such as comments, reactions or attachments on an invoice. The app
declares each kind of record once, as a subject type, with who can see one. Every feature checks the same rules.

```ts
export const app = createBetterApps({
  database,
  identity,
  subjects: {
    invoice: {
      getOrgId: ({ subjectId }) => invoices.orgOf(subjectId),
      canView: ({ actor, subjectId }) => invoices.canRead(actor, subjectId)
    },
    page: { canView: () => true, publicRead: true }
  },
  features: [
    comments({ subjects: { invoice: { canComment: ({ actor, subjectId }) => invoices.canEdit(actor, subjectId) } } })
  ]
})
```

- `canView` says whether a signed-in user can see a subject, and so what features attach to it. `canViewMany` answers
  for many pairs at once, such as with one query; without it, `canView` runs for each pair.
- `getOrgId` returns the organization that owns a subject. Features store it with what they attach, so ids repeated
  across organizations never mix. It's required when the identity adapter reports organizations. `getOrgIds` answers for
  many subjects at once, for lists; without it, `getOrgId` runs for each.
- `publicRead` lets signed-out visitors see subjects: `true` for all of them, or a check per subject. Nobody, by
  default. `publicReadMany` answers for many subjects at once; without it, `publicRead` runs for each.
- `isRestricted` says whether only some people in the organization can see a subject, such as a thread for staff, so
  features don't tell everyone there about it. Answer `true` for one that's gone. Without it, no subject of the type is
  restricted.
- Each feature adds its own rules on top, such as who can comment. A feature that uses a subject type the app doesn't
  declare stops `createBetterApps` with an error.
- Features declare subject types for their own records, such as comments' `comments.comment`, so a reaction on a comment
  follows the comment's access.
- Actions and subscribers check access through `context.subjects`, and server code through `app.subjects`:
  `canView(actor, { subjectType, subjectId })`, `canViewMany`, `isPublic`, `isPublicMany`, `isRestricted`, `getVisitor`,
  `getVisitors`, `getOrgId` and `getOrgIds`. The lists make one call per subject type. `null` as the actor is a
  signed-out visitor. Only `has` and `isRestricted` take a type that nobody declares, which counts as restricted. Checks
  receive the `db`, `identity` and `subjects` as a second argument, for subject types that read Better Apps' tables.

## Access grants

A feature can let a request see subjects the app's rules don't let its sender see, such as a record shared through a
link. It declares `grants`, whose `getShares(checks, { reportError }, context)` returns what's shared through each
check's `request`: a list for each check, the latest share last.

```ts
const passes = defineFeature({
  id: "passes",
  grants: {
    getShares: async (checks) =>
      Promise.all(
        checks.map(async ({ request, subjectType, subjectId }) => {
          const pass = await readPass(request)
          return pass && subjectType === "invoice" && pass.invoiceId === subjectId
            ? [{ person: { id: `pass:${pass.id}`, name: pass.name }, metadata: { canComment: true } }]
            : []
        })
      )
  }
})

await app.subjects.canView(actor, { subjectType: "invoice", subjectId }, { request })
```

- A share has the `person` it was made for, or `null` for anyone, and `metadata`, the app's own data. Better Apps hands
  the metadata back and never acts on it. A `person.id` must differ from the id of anyone else the app names as an
  `external` author, since features tell people apart by it.
- One share lets its visitor see the record, and does nothing more. Changing anything takes a rule the app wrote, which
  reads the shares with [`getVisitor`](#visitors).
- Shares count only in checks that pass the request: `canView(actor, ref, { request })`, or `request` on a check given
  to `canViewMany`. Without it, only the app's rules answer.
- Pass the request only for checks about the person who made it. Checks for other people, such as who a mention reaches,
  leave it out, and so do checks before a write, unless the app has a rule for what was shared.
- `canView` and `canViewMany` ask only about the checks the app's rules refuse. Each feature is asked once per call,
  with every request in it, such as one per live connection, so it can read what they all carry in one query. Repeated
  checks are asked once for each actor, record and request.
- Each check has its `actor`, or `null` for a signed-out visitor, so a share can depend on who's signed in. `isPublic`
  stays about the app's rules.
- A feature that recovers from an error, such as a lookup that failed and so shared nothing, passes it to `reportError`.
  It goes to the app's `onError` as the feature's, with a checked request's `waitUntil` when one has it, and the check
  goes on. A feature that throws shares nothing for that check, and its error goes to `onError` the same way.

## Visitors

`getVisitor` says who's visiting a record and what was shared with them, whether or not they have an account:

```ts
const invoice = { subjectType: "invoice", subjectId }
const { author, shares } = await app.subjects.getVisitor(invoice, { actor, request })
const mayComment = shares.some((share) => share.metadata?.canComment === true)
```

| Visitor        | How they got in       | `author`                                                      |
| -------------- | --------------------- | ------------------------------------------------------------- |
| A user         | They signed in        | `{ type: "user", userId }`, whatever was shared with them     |
| A named person | A share made for them | `{ type: "external", name, id }`, with the share's `person`   |
| A guest        | A share for anyone    | `{ type: "guest", name: "", id }`, or `null` without a cookie |
| Someone else   | A public page         | `null`                                                        |

- It reports facts and decides nothing, so ask `canView` whether they can see the record.
- An action's `actor` and `author` stay `null` for guests and named people, so a feature that never calls `getVisitor`
  treats them as signed out.
- Someone who opened shares made for several people acts as one of them at a time: `shares` keeps the ones for whoever
  came last, in the order of the app's `features`, and every share for anyone.
- `getVisitors(checks)` answers for many at once, in order, for lists and live connections.
- A guest's id comes from a cookie, `better-apps-guest`. Send `guestCookie(request, { domain, maxAge })` as `Set-Cookie`
  when someone opens something shared with anyone. It keeps the secret the browser already has, for a year unless
  `maxAge` says otherwise, in seconds.
- The cookie holds a random secret, and the id is a hash of it and the record. So the id is safe to show to others, and
  differs on every record. Clearing cookies, or another browser, makes a new guest.

[Visitors and shared access](docs/visitors.md) covers the rules behind this, and what each feature shares and allows.

## Identity

The identity adapter reads the signed-in user from a standard `Request`, so one adapter works on any framework.
`getActor(request)` returns `{ userId, orgId, roles }` or `null`, with `anonymous: true` for a user who signed in
without saying who they are. `getActorsFor(userIds, orgId)` builds actors for other users in one call, leaving out
non-members. Optional `getUsers` and `searchUsers` look up names and suggestions. A feature that names people in an
answer gets them from `lookupProfiles(identity, userIds)`, which leaves out their email addresses. A user's
`emailVerified` says whether the provider checked that the address is theirs, and without an answer, treat it as
unchecked. Optional `listMembers({ orgId, role, limit })` lists an organization's members who have a role, as
`{ userIds, hasMore }`, for counting everyone with it. `hasMore` says that more members have the role, or may have it.
`localIdentity()` is for apps without sign-in: every request acts as one local user, outside any organization.

Two rules cover most of what features let people do. `isOrgAdmin(actor)` is for owners and admins, and it's who manages
an organization's links, domains and webhooks until the app says otherwise. `isInOwningOrg(actor, orgId)` says whether
someone is acting in the organization that owns a record. Use it when anyone can see the record, such as a public page,
since roles only count in someone's own organization.

[`@better-apps/identity-better-auth`](../../adapters/identity-better-auth/README.md),
[`@better-apps/identity-clerk`](../../adapters/identity-clerk/README.md) and
[`@better-apps/identity-workos`](../../adapters/identity-workos/README.md) read users from those providers.

## HTTP

`app.handler` answers the features' actions as JSON, each at [its own method and path](#restful-calls) below
`{basePath}/{feature}`. It also serves the features' [routes](#routes). The base path is `/api/apps` unless you set
`basePath`. It works on any runtime with the Fetch API.

- Other methods get 405 with `Allow`, bodies that aren't `application/json` get 415, so cross-site forms can't call
  actions, and bodies over `maxBodySize` (1 MiB by default) get 413.
- Unknown and server-only actions get 404.
- A `BetterAppsError` returns its code and message: `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404,
  `INVALID_INPUT` 400 with the schema's issues, `CONFLICT` 409, `RATE_LIMITED` 429, and 400 for other codes unless the
  error names a status. Its `issues` go with it, each with a `message`, a `path` and the `reason` a feature gives it for
  code to act on. One with `retryAfter`, in seconds, also sends `Retry-After`. Any other error returns 500
  `INTERNAL_ERROR` without details and goes to `onError`, which logs it with `console.error` by default.
- An error of a failed query reaches `onError` without the values it had, so what people saved doesn't end up in a log.
  In the database's own message, everything quoted is left out, except names such as a column's or a key's. Call
  `hideQueryValues(error)` before you log one of your own.

### RESTful calls

A feature's `http` lists the method and path of every action that isn't `serverOnly`. Keep it in a module without server
code, since the browser's [client](#client) takes the same list:

```ts
// events/http.ts
import type { FeatureHttp } from "better-apps"

export const eventsHttp = {
  list: { method: "GET", path: "/events", query: { limit: "number", hostIds: "list", data: "json" } },
  get: { method: "GET", path: "/events/:eventId" },
  create: { method: "POST", path: "/events", created: "/events/:event.id" },
  cancel: { method: "PUT", path: "/events/:eventId/cancellation", headers: { key: "booking-key" } },
  remove: { method: "DELETE", path: "/events/:eventId" }
} as const satisfies FeatureHttp

// events/index.ts
export const events = defineFeature({ id: "events", http: eventsHttp, actions: { list, get, create, cancel, remove } })
```

- **A path starts below the feature's own address**, so `get` answers `GET /api/apps/events/events/e1`. A segment that
  starts with `:` is a field of the input. The feature's address has its id in kebab-case, so `shortLinks` answers at
  `/api/apps/short-links`.
- **`/` is the feature's own address**, for a feature named after its one main thing: with the paths `/` and `/:linkId`,
  short links answer at `GET /api/apps/short-links` and `GET /api/apps/short-links/l1`.
- **`GET` and `DELETE` take the rest of their input from the query, and the others from a JSON body.** An address only
  carries text, so `query` names the fields that aren't: `number`, `boolean`, `list`, sent by repeating the field,
  `nullable`, for text or a `null` that's sent as an empty value, and `json`. Dates travel as ISO text. A `PUT` or
  `PATCH` with nothing for its body can leave it out. Input in the other place gets 400, so a filter or a version check
  never goes unread.
- **`headers` are fields that travel in a header**, as the header's name by field. Use them for secrets, since an
  address ends up in logs and in the browser's history. A field that isn't text travels as JSON, as in
  `headers: { author: { name: "shown-author", kind: "json" } }`. The client writes characters outside printable ASCII as
  `\uXXXX`, since a header can't carry them. A request that sends a header's field anywhere else gets 400.
- **`created` is where to read what a call made**, filled in from its output. The call then answers 201 with that
  address in `Location`. A call that returns nothing answers 204.
- A `GET` also answers `HEAD`. Only use it for a call that changes nothing, since a browser sends one from any link.
- Every answer has `Cache-Control: private, no-store`, so no cache gives one person's answer to another.
- `app.api` and the client call the action by its name, whatever its address.
- Creating the app fails for an action without an address, two actions with the same method and path, a list that names
  an action browsers can't call, a field in two places, and a `created` where no `GET` answers.

### Describing calls

The doc comment on a call says what it's for and which errors it answers with. Editors show it on `app.api` and on the
client, and it's what a call's OpenAPI spec is made from:

```ts
export const events = defineFeature({
  id: "events",
  http: eventsHttp,
  actions: {
    /**
     * Cancels an event for everyone in it.
     *
     * It can still be read, with the reason.
     * @throws NOT_FOUND It doesn't exist, or the caller can't see it.
     * @throws CLOSED It has started.
     */
    cancel: defineAction({ input: cancelInput, handler: cancelEvent })
  }
})
```

- The first paragraph is one sentence about what the call does. Details go in the next ones.
- A `@throws` names one of the feature's error codes, and says when it comes. Its status comes from the feature's error
  class. What core answers for any call, such as `INVALID_INPUT` for input that doesn't fit, needs no line.
- What a call takes comes from its `input` schema, with the doc comments of its type's fields, and what it answers comes
  from the type its handler returns. A field that only the app's server can send, such as an `orgId`, is left out when
  its schema has `.meta({ serverOnly: true })`. The handler still has to refuse it.

## Routes

Features serve public pages and endpoints from `app.handler` besides actions, such as a short link's redirect at
`GET /s/:code` or a file upload at `PUT /api/apps/attachments/files/:fileId/content`. Each is declared with
`defineRoute` under the feature's `routes`, keyed by name:

```ts
const links = defineFeature({
  id: "links",
  routes: {
    open: defineRoute({
      path: "/s/:code",
      method: "GET",
      handler: async ({ params, db, waitUntil }) => {
        const link = await db.findOne<{ id: string; url: string }>({
          model: "links.link",
          where: [{ field: "code", value: params.code }]
        })
        if (!link) {
          return new Response("Not found", { status: 404 })
        }
        waitUntil(
          db.incrementOne({ model: "links.link", where: [{ field: "id", value: link.id }], increment: { clicks: 1 } })
        )
        return Response.redirect(link.url, 302)
      }
    })
  }
})
```

- `path` starts at the site's root. A segment starting with `:` matches any one segment and reaches the handler in
  `params`, decoded. A literal segment wins over a parameter, so `/s/new` is matched before `/s/:code`.
- A route may sit under `basePath`, such as `GET /api/apps/attachments/files/:fileId/content`. The app's catch-all route
  at the base path then serves it too. It can share an action's address when each takes another method, so a sender can
  post to the list that a page reads.
- The handler gets the `request` as it arrived, its body unread, so an upload can stream straight to storage. Actions'
  `maxBodySize` and JSON checks don't apply; a route checks what it accepts itself.
- The response goes out as the handler returns it: streamed bodies, statuses such as 206 and 304, and headers.
- `GET` routes also answer `HEAD`, without a body: the handler's body is cancelled, so a stream it opened closes. A path
  that matches with another method gets 405 with `Allow`, which names the methods of the routes and actions there.
- The handler receives the `request`, its parsed `url`, such as for its host, `params`, `db`, `identity`, `subjects`,
  `now`, `getActor()`, which reads the signed-in user only when called, `waitUntil(promise)`, `emit` and
  [`measure`](docs/telemetry.md#in-a-feature).
- `waitUntil` keeps work running after the response, such as recording a click, with the platform's `waitUntil` that
  `app.handler` receives. Without one, or when it throws, the response waits for the work. A failure goes to `onError`
  with the feature and route, and never changes the response.
- `emit` adds an event to the route's next `db.batch`, as in an action, such as the batch that records a click. Events
  emitted outside a batch are written once the response is sent and the work handed to `waitUntil` has settled. Then
  they're delivered, in the same `waitUntil`. Route events have no actor or author, since reading the visitor costs a
  lookup. Events not yet written when the handler throws are dropped.
- A `BetterAppsError` answers as actions' errors do. Any other error answers 500 and goes to `onError`.
- A route's doc comment says what it's for and what it throws, [as on an action](#describing-calls). Its `docs` say what
  it takes and answers, since the handler reads the request by itself: its `params` in the path, `query`, `headers`,
  `bearer` token, `body` and `answers` by status. They describe the route and check nothing.
- Creating the app fails for a malformed path, one that could match the address of an action with the same method, or
  two routes with the same method and path.
- Frameworks route paths outside the base path to `app.handler` the way they route the base path, such as with a
  catch-all route at `/s`.

## Client

`better-apps/client` calls the actions from the browser, with no framework and no server code in the bundle. Pass the
app's type for typed calls; the import is type-only.

```ts
import { createBetterAppsClient } from "better-apps/client"
import { eventsHttp } from "./events/http"
import type { app } from "./server/app"

const client = createBetterAppsClient<typeof app>({ http: { events: eventsHttp } })
await client.events.cancel({ eventId: "e1" })
```

- **`http` has the [list of calls](#restful-calls) of each feature**, since the app's type can't tell the client what
  the paths are. TypeScript asks for a list that's missing. Without type checks, the first call to that feature throws
  an error that names it. Input an address can't carry, such as an empty id, is refused as `INVALID_INPUT` before it's
  sent.
- Server-only actions are left out of the client's types, and `app.handler` answers them with 404.
- Outputs arrive as JSON, so dates are ISO strings, and the types say so. Feature clients, such as comments', turn the
  dates they know back into `Date`s.
- A failed call throws a `BetterAppsClientError` with the server's `code`, `status` and `issues`, or `NETWORK_ERROR`
  when the server can't be reached.
- `refusalStatus(error)` returns 401, 403 or 404 for an access refusal, using the HTTP status or the app's error code.
  It returns `undefined` for other failures.
- Each call takes a `signal` as its last argument, such as `client.events.list(input, { signal })`. A cancelled call
  throws `ABORTED`. One cancelled while `headers` resolve is never sent, so a sign-out can stop calls that would
  otherwise go out with the next person's token.
- `baseURL`, `basePath`, `headers`, `credentials` and `fetch` change how calls are sent. Tests can pass a `fetch` that
  calls `app.handler` directly.
- `untilRemoved(call)` waits for a call that removes something, and is also done when it was gone already.
- `splitForAddress(items, field, max)` splits a list that travels in an address, such as record ids, into ones that fit.
- `createStore(initial)` makes the store feature clients keep their state in: `getSnapshot`, `subscribe` and `setState`,
  which framework layers such as [`@better-apps/react`](../../integrations/react/README.md) bind to.

### Batching record loads

Use `createSubjectLoader(max, read)` from `better-apps/client` to group calls to `load(subjectType, subjectIds)` in the
same tick. The loader combines duplicate IDs for each subject type and calls `read(subjectType, ids)` once per page. It
limits each page to `max` records and splits long addresses with `splitForAddress`.

Each call waits for its own pages. If one page fails, only callers that requested an ID on that page receive the error.
For example, with a limit of 50 records, a caller that requests records 1–50 can succeed even if another caller's
request for record 51 fails.

Call `reset()` when the viewer changes. It rejects queued loads with `ABORTED`. The feature client handles requests
already in flight and updates its own store.

### Shared queries

Scheduling and webhooks each use one `createQueryStore` per client. A feature supplies its read function and describes
which responses contain pages. It can also identify a record it already knows is gone. The store indexes reads by
`queryKey(name, input)`, ignoring the order of top-level filters. Use `parseQueryKey(key)` on a key from `queryKey` to
recover the name and serialized input. Dates become strings and filters with undefined values drop out.

- `show` keeps a read current while a view is open. Call the returned function when the view closes. `refresh` polls
  visible reads and leaves requests in progress alone.
- `loadMore` waits for a refresh and uses its new cursor. Concurrent requests share one next page. If the refresh fails,
  the store records the error and skips the page. A refresh tries to refill the visible list, fetching up to 100 rows
  per request. The store drops duplicate rows by `id` or the feature's `idOf` function.
- `UNAUTHENTICATED`, `FORBIDDEN` and `NOT_FOUND` clear the previous answer. HTTP 401, 403 and 404 do the same even
  without a JSON error body. Supply `accessKey(name, input, refusal)` to clear related answers together. For each read,
  `refusal.name` identifies the request that failed and `refusal.status` gives its HTTP status or the equivalent of its
  error code. The store discards cached results and ignores outstanding responses with the same access key. Other
  failures keep the previous data visible. When a related read is on screen, `errorFor(input, relatedStatus)` can supply
  that read’s own error. For example, a list can report a permission denial while its records stay hidden as missing.
- `write` shares a pending request by key and tracks the affected ids. After a successful change, the feature calls
  `invalidate` to update cached records, discard obsolete responses and reload visible reads. Subscribers receive one
  snapshot with the local changes and all visible refreshes, then one update as each response arrives.
- `reset` cancels requests, forgets cached data and reloads visible reads for the new session.

## Events

### Emitting

A feature lists the events it emits once, in `setupFeature`, each with the type of its data. Declare its actions, routes
and the feature itself with what that returns:

```ts
import { defineEvent, setupFeature, type ActionContext } from "better-apps"

export const noteEvents = {
  "note.added": defineEvent<{ noteId: string; addedAt: Date }>()
}
const { defineAction, defineRoute, defineFeature } = setupFeature({ events: noteEvents })

function tellAdded({ emit, now }: ActionContext<unknown, typeof noteEvents>, noteId: string) {
  emit("note.added", { noteId, addedAt: now })
}
```

- `emit` takes only these events, in actions, routes and event handlers alike. The editor suggests their names, and then
  the fields of that event's data. A wrong name doesn't compile, and neither does a field that's missing, misspelled or
  of another type.
- `emit` returns nothing. The event is saved together with the feature's change, and its handlers run after that.
- A helper that emits takes `ActionContext<unknown, typeof noteEvents>`, as above, or `RouteContext` or `EventContext`
  with `typeof noteEvents`.
- `defineAction`, `defineRoute` and `defineFeature` from `better-apps` itself are for features that emit nothing, so
  their `emit` takes no events.

### Which organization an event is about

An event can say which organization it's about. Then a feature with [`onAny`](#hearing-every-event), such as one that
tells other systems what happens, hears it without knowing the feature it's from. An event that doesn't say stays
between its feature and the handlers that name it.

```ts
export const noteEvents = {
  "note.edited": defineEvent<{ noteId: string; orgId: string | null; previousText: string }>({
    getOrgId: ({ orgId }) => orgId,
    getSubjects: ({ noteId }) => [{ subjectType: "notes.note", subjectId: noteId }],
    isRestricted: ({ noteId }, { subjects }) => subjects.isRestricted({ subjectType: "notes.note", subjectId: noteId }),
    omit: ["previousText"],
    example: { noteId: "note_example", orgId: "org_example", previousText: "Call Alex" }
  })
}
```

- `getOrgId` gives the organization, or `null` for an event outside any. Empty text counts as `null`. It's asked about
  the data as it's sent, and again as it was kept, when dates are text.
- `getSubjects` names the records the event is about, the most specific first, such as an answer and then its form. It's
  asked about the same data as `getOrgId`. Webhooks finds what it sent about a record by them. Without it, the event
  names none.
- `isRestricted` says whether only some people in the organization may see what the event is about. It's asked when the
  event is delivered, and can read the app's [subjects](#subjects). When it throws, the event is tried again later.
  Without it, everyone in the organization may.
- `omit` names fields of the data that `onAny` never gets. Handlers in `on` do.
- `example` is made-up data the event could have, such as for trying out what receives it.

### Listening

A feature listens to other features' events with `on`. `EventHandlers` types what each event carries, from the type that
its feature exports for that:

```ts
import type { DomainsEventData } from "@better-apps/domains"
import { defineFeature, type EventHandlers } from "better-apps"

const domainEmails = defineFeature({
  id: "domainEmails",
  on: {
    domains: {
      "domain.verified": ({ data }) => sendDomainVerified(data.domain)
    } satisfies EventHandlers<DomainsEventData>
  }
})
```

A feature exports that type as `ReceivedEventData<typeof domainEvents>`, from the events it declares with `defineEvent`.
Events are kept as JSON, so this type and `app.$Infer.Events` both give a `Date` as text. Handlers that emit their own
feature's events name those too, as in `EventHandlers<DomainsEventData, typeof noteEvents>`.

An app's own code needs no feature for this. It declares its events in `createBetterApps`, sends one with `app.emit`,
together with its own database writes, and listens with `on`. See [the app's own events](docs/app-events.md).

A handler receives the event and a context with `db`, `identity`, `subjects`, `emit`, `waitUntil` and `canStart`:

- `waitUntil` keeps work running after the handler is done, such as a request to a slow server, so it doesn't hold up
  the others. If that work fails, `onError` hears of it, and the event isn't tried again. It's `undefined` when whoever
  delivers the event has none, so the handler waits for the work itself.
- `canStart()` says whether there's room for more of a long job, such as removing thousands of rows. Do one part, go on
  while it's `true`, and leave the rest for the next run with an event that's `later`. It turns `false` when delivery
  [stops for this run](#delivery).

### Hearing every event

A feature with `onAny` hears every event that says
[which organization it's about](#which-organization-an-event-is-about), whatever feature it's from, and the app's own:

```ts
const activity = defineFeature({
  id: "activity",
  onAny: {
    wants: async (events, { db }) => {
      const followed = await findFollowed(db, events)
      return events.map(({ orgId }) => orgId !== null && followed.has(orgId))
    },
    handle: async (event, { db }) => {
      if (!event.isRestricted) {
        await addToActivity(db, event)
      }
    }
  }
})
```

- `wants` is asked once for each write, before it, about the events in it that no handler in `on` hears, and answers for
  each in the same order. One that nobody wants isn't saved. When `wants` throws, that goes to `onError`, and the events
  are saved.
- `wants` reads through the `db` it's given. That's the app's own transaction when an event is
  [sent in one](docs/app-events.md#in-a-transaction-of-the-apps-own), so another connection could wait for it forever.
  On PostgreSQL a query that fails there undoes the whole transaction, so `wants` keeps to queries that no event's data
  can make fail.
- `handle` gets each event with its `orgId`, `subjects` and `isRestricted`, and without the fields in `omit`. It also
  gets events this feature didn't want, when somebody else listens to them, so it checks again what matters.
- The handlers in `on` that name an event have had it before `handle` gets it, those of the app too. So an app that
  erases what other features keep about a record, while it handles that the record is gone, doesn't erase that event.
- With such a feature in the app, two events that say which organization they're about can't have the same name.
  Otherwise the app doesn't start, and the error names both features.

### Delivery

- `emit` adds an event to the action's next `db.batch`, so it's written to the core's outbox in the same transaction as
  the change, or in the same `batch()` on D1. Events emitted outside a batch are written after the handler returns. If
  the batch fails, its events are never written. Several events go in one `createMany`.
- Once written, events are delivered to every subscriber, starting as soon as the action finishes. With a `waitUntil`,
  such as a Worker's execution context, the response doesn't wait for delivery, and `waitUntil` keeps it running after
  the response is sent. Without one, or if `waitUntil` throws, the call waits for delivery.
- A run stops taking new events after 30 seconds, or once it has made about half of the
  [queries that the database allows](#limits), so the handlers under way have room to finish. The rest waits for the
  next `app.deliverEvents()`.
- A long run of deliveries lets other work in every few milliseconds. With a database in the same process, such as
  SQLite in Node, other requests would otherwise wait until the run is done.
- Every subscriber gets an event, also after one that fails. An event they all handled is removed from the outbox. One
  that a subscriber failed on stays, with each failure reported through `onError`, and `app.deliverEvents()` hands it to
  all of them again after a backoff: 30 seconds, doubling up to an hour. Call it from a scheduled job. Delivery is at
  least once, so subscribers skip event ids they've already handled.
- When delivery has a `waitUntil`, a report `onError` is still making is handed to it too, so it isn't cut off. Pass a
  scheduled job's own `waitUntil` to `app.deliverEvents({ waitUntil })` for the same, and for the work that handlers
  keep running.
- `emit(type, data, { later: true })` writes an event the same way but leaves it for the next `app.deliverEvents()` run,
  so a bulk job can do a step per run and continue in the next instead of in one long request. A subscriber's later
  events are written with its event's removal, so a delivery that fails or is retried emits them once, even when a
  delivery that outlived its lease and the run that took the event over both finish.
- `emit(type, data, { availableAt })` writes an event that's due at that time, such as a recheck scheduled for tomorrow.
  The first `app.deliverEvents()` run at or after it delivers the event, and runs before then don't read it, so a
  scheduled event costs nothing until it's due. It implies `later`.
- An event has the `actor` and `author` of the call that emitted it. `emit(type, data, { author })` names someone else,
  such as the guest [`getVisitor`](#visitors) returned. `{ author: null }` names nobody, so the event has no `actor`
  either, such as for a vote whose voters stay private.
- Events nobody subscribes to, or wants, aren't written. The outbox table, `btap_event`, is generated for every app, so
  one can start listening without changing its database.

## Scheduled work

A feature with work of its own that's due, such as retries, does it in `scheduled`. It runs in each
`app.deliverEvents()`, after the events that were waiting, so an app needs one scheduled job for all its features:

```ts
const reminders = defineFeature({
  id: "reminders",
  scheduled: async ({ db, reportError }) => {
    const due = await findDue(db, { limit: 100 })
    for (const reminder of due) {
      await send(reminder).catch(reportError)
    }
    return { hasMore: due.length === 100 }
  }
})
```

- It does one part at a time. While it returns `{ hasMore: true }`, it's called again in the same run, after the events
  that part emitted were handled. So a long job's events don't pile up in front of everybody else's.
- Each feature does at least one part in every run. It isn't called again once `canStart()` is `false`: 30 seconds after
  the features' work started, or once the run has made about half of the [queries that the database allows](#limits). A
  part that takes long checks `canStart()` itself. What's left is for the next run.
- The context has `db`, `identity`, `subjects`, `emit`, `waitUntil`, `canStart`, `reportError` and
  [`measure`](docs/telemetry.md#in-a-feature). Its events name nobody, unless `emit` gets an `author`.
- The features do their work side by side, also when nobody listens to events. A failure goes to `onError` with the
  feature's id, and the others go on.
- Two runs can overlap, such as when a job starts while the last one is still at it, so claim what you work on.
- `app.deliverEvents({ scheduled: false })` leaves this work out, for an app that only wants its events to go out. What
  `app.deliverEvents()` returns counts the events of this work too.

## Telemetry

An app can see in its own monitoring how long calls, queries and events take, and which fail. It turns that on with
`telemetry: openTelemetry({ trace, metrics })`, or on Cloudflare with `telemetry: workersTracing(tracing)`. Nothing is
recorded without it, and what people write never is. See [Telemetry](docs/telemetry.md).

## Limits

A database can allow only so many queries in one request, as Cloudflare D1 does. Its adapter says how many, in
`db.limits.queriesPerRequest`. The core counts the queries of each request and each `app.deliverEvents()`, and stops
starting new work about halfway. A `batch` counts as one. A database without such a limit leaves it out, and nothing is
held back. See [the Drizzle adapter's limits](../../adapters/database-drizzle/README.md#usage) to change the number.

## Pages of a list

`readPage` reads a page of a feature's list, 20 items unless `limit` says, and up to 100:

```ts
const { items, cursor } = await readPage<MentionRow, Mention>(db, {
  model: "mentions.mention",
  where: [{ field: "userId", value: actor.userId }],
  sortBy: { field: "createdAt", direction: "desc" },
  cursor: input.cursor,
  limit: input.limit,
  show: async (rows) => mentionsFor(actor, rows)
})
```

- **`cursor` is what the next page takes**, or `null` on the last one. One that's broken, or from another list or order,
  is refused with `INVALID_INPUT`.
- **`show` makes an item of each row**, or `null` for what somebody can't see. It returns as many as it got, in the same
  order. The page reads on until it's full, so it's only shorter when nothing is left, and its `cursor` never says that
  there's more when there's nothing more they can see.
- **`sortBy` ends with the `id`**, which `readPage` adds, so rows with the same time are never skipped or shown twice.
- **Later pages are as fast as the first**, when an index has the columns of `where` and then those of `sortBy`.
- `matchAny`, `distinct` and `select` work as in `findMany`. `read` finds the rows another way, such as with a query for
  each place where they can be: it gets `{ sortBy, after, limit }`, and returns that many rows unless none are left.
- For a list that isn't rows of one table, `pageCursor(list, fields)` makes and reads cursors that are refused in the
  same way.

A browser client can import `pageSize` and `largestPage`, which are 20 and 100, from `better-apps/client`.

## Tables

- A table's name in the database starts with `btap` and its feature's id, so it never clashes with a table of the app or
  of another library. The `thread` table of a feature with the id `comments` is `btap_comments_thread`, or
  `btapCommentsThread` in an app that generates its tables in camelCase. The outbox is `btap_event`.
- A feature's `schema` and its `references` use the short name, such as `thread`. Reads and writes put the feature's id
  in front:

  ```ts
  await db.findMany({ model: "comments.thread", where: [{ field: "orgId", value: orgId }] })
  ```

- A feature's `references` can only name its own tables, so each feature can be added and removed on its own.
- An id of a user, an organization or a record can have up to 150 characters, which fits the tables on every database.
  Features check the ids that calls give them with `maxIdLength`.
- Besides reads and writes, `DatabaseAdapter` sorts on several fields with an `after` cursor, counts rows per group,
  creates many rows at once and runs several writes as one atomic `batch`, which can include a `createMany`. `batchWith`
  runs the app's own queries before such writes, and saves nothing when the first of them all changes no row.
  `withTransaction` writes in a transaction of the app's own. `app.emit` uses both.
- A feature uses `batchWith` too, for a change that only one of several can make, such as closing something that's open:
  `queries` stays empty, and what it emitted before is saved with the change or not at all.
- A `where` compares fields, values inside a `json` field with a `path`, and rows that a reference joins with `matches`.
  With `anyOf`, one of several lists of conditions has to match. `matchAny` finds rows that match in any of several
  ways, and `distinct` keeps the first for each value of a field. See
  [how the Drizzle adapter runs them](../../adapters/database-drizzle/README.md#behavior).
- A unique index can include an optional field. Any number of rows can leave it empty, and no two can have the same
  value.
