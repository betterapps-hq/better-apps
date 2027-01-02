# @better-apps/query

A route loader and a React component can ask for the same data. Give them the same Better Apps client and they share a
TanStack Query cache, including requests in flight.

## Read and write without React

Each feature exposes its endpoints through `/query`. Pass the type of your server app to use its configured subjects and
fields. Importing that type adds no server code to the browser.

```ts
import { createAttachmentsRepository } from "@better-apps/attachments/query"
import type { BetterAppsClient } from "better-apps/client"
import type { app } from "./server/app"

const { endpoints } = createAttachmentsRepository<typeof app>()

export function loadInvoiceFiles(client: BetterAppsClient<typeof app>, subjectId: string) {
  return endpoints.attachmentFiles.run(client, { subjectType: "invoice", subjectId })
}
```

Use `.run(client, input)` for a read or a write. A paginated read returns `pages` and `pageParams`. The server supplies
the next cursor. Call `.more(client, input)` to load the next page. Use `.options(client, input)` to supply a read to a
TanStack observer.

## Bind React hooks

Mount [BetterAppsProvider](../../integrations/react/README.md#usage) with the same client. Bind the repository once at
module scope. Each hook gets its client from the nearest provider.

```tsx
import { createAttachmentsRepository } from "@better-apps/attachments/react"
import type { app } from "./server/app"

export const { useAttachmentFiles, useRemoveAttachment, useReorderAttachments } =
  createAttachmentsRepository<typeof app>()

export function useInvoiceFiles(subjectId: string) {
  const subject = { subjectType: "invoice", subjectId } as const
  const files = useAttachmentFiles(subject)
  const remove = useRemoveAttachment(subjectId)
  return {
    files,
    removeFile: (fileId: string) => remove.mutateAsync({ ...subject, fileId })
  }
}
```

A read returns a TanStack query result. Use `fetchNextPage()` on a paginated result. Most writes return a mutation
result with `mutateAsync`, `isPending` and `error`. A command hook such as `useRotateDestinationSecret()` returns an
async function. Only the caller receives its result. Booking credentials, one-time secrets and approval preview inputs
stay out of mutation history.

Pass a non-secret record ID to a mutation hook when a view can switch records during a save. TanStack resets that hook's
mutation state when the ID changes. The original caller still receives the result of its own save.

A read hook accepts `enabled`, `staleTime` and `refetchInterval` as a second argument. These options affect that
observer. A mounted file query refreshes before its earliest signed URL expires.

## Find a feature

Each feature exports the same factory name from two entry points. Use `/query` in loaders and `/react` to add hooks. The
React entry point also exports a ready-to-use repository with the default types.

| Package                                                                          | Factory                       | Default in `/react`     |
| -------------------------------------------------------------------------------- | ----------------------------- | ----------------------- |
| [`@better-apps/domains`](../../features/domains/README.md)                       | `createDomainsRepository`     | `domainsRepository`     |
| [`@better-apps/short-links`](../../features/short-links/README.md)               | `createShortLinksRepository`  | `shortLinksRepository`  |
| [`@better-apps/attachments`](../../features/attachments/README.md)               | `createAttachmentsRepository` | `attachmentsRepository` |
| [`@better-apps/reactions`](../../features/reactions/README.md)                   | `createReactionsRepository`   | `reactionsRepository`   |
| [`@better-apps/comments`](../../features/comments/README.md)                     | `createCommentsRepository`    | `commentsRepository`    |
| [`@better-apps/approval-workflows`](../../features/approval-workflows/README.md) | `createWorkflowsRepository`   | `workflowsRepository`   |
| [`@better-apps/scheduling`](../../features/scheduling/README.md)                 | `createSchedulingRepository`  | `schedulingRepository`  |
| [`@better-apps/webhooks`](../../features/webhooks/README.md)                     | `createWebhooksRepository`    | `webhooksRepository`    |
| [`@better-apps/mentions`](../../features/mentions/README.md)                     | `createMentionsRepository`    | `mentionsRepository`    |

Collaboration owns connections and Anchors tracks DOM elements. Use their lifecycle hooks directly. Upload transfers,
optimistic edits and live events have feature-specific clients. The client that completes an upload also refreshes
affected file queries.

## Refresh a feature

Call `repository.refresh(client)` to invalidate the feature's queries and refetch active reads. Use
`repository.reset(client)` to discard its data and cancel outstanding work, including queued writes. Other features keep
their data.

## Choose the cache lifetime

Create one Better Apps client per server request and per signed-in viewer and organization in the browser. When the
viewer changes, call `resetSession(previousClient)` and supply a fresh client to the provider. Changing clients remounts
the provider's children, including their local state.

`queryClientFor(client)` returns the TanStack QueryClient. Reads stay fresh for 30 seconds by default. A successful
write cancels obsolete reads before invalidating affected queries. A denied read clears protected data in its permission
group. A temporary failure can keep the previous result. Keep private data out of persisted snapshots.

## Define a feature

Bind the feature once with `createRepository`. The endpoint name determines the hook name. The argument to `build.query`
or `build.mutation` names a public server action and supplies its input and result types.

```ts
import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { DomainsFeature } from "./feature"

export function createDomainsRepository<App = BetterApp>() {
  return createRepository<DomainsFeature, App>({ feature: "domains" }).endpoints((build) => ({
    listDomains: build.query("list"),
    setPrimaryDomain: build.mutation("setPrimary", { invalidates: [["domains"]] })
  }))
}
```

In the React entry point, `createHooks(createDomainsRepository<typeof app>())` from `@better-apps/react` adds
`useListDomains` and `useSetPrimaryDomain`. React and headless callers share the same cache and write behavior.

| Builder         | Use it for                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `query`         | A cached read, including a POST that looks up a batch of statuses                                     |
| `infiniteQuery` | A list with a cursor. TanStack tracks pages for each filter                                           |
| `batchQuery`    | One cache entry per subject. Reads in the same turn share requests by viewer, action and subject type |
| `mutation`      | A change with pending state, an error and a result                                                    |
| `command`       | A call whose input and result should stay out of query and mutation history                           |

For a direct mutation, specify the keys it invalidates. Use `commit` to patch loaded data before refetching and
`ignoreMissing` for an idempotent removal. A custom `write` can adapt a different signature. Use `invalidates: []` when
that function updates all affected reads.

For a batch read, name the field containing the results by subject ID and the maximum subjects per request. For example,
Comments uses `build.batchQuery("countThreads", { field: "counts", limit: 50 })`. All three read builders accept a
`refetchInterval` callback. Attachments uses it to renew signed URLs before they expire.

## Reuse a feature client

If the client already coordinates writes, bind it once. Comments shares the reads from `queries.ts` between the headless
client and the repository. Each mutation calls the matching client method with one input object. The client owns
optimistic updates and invalidation.

```ts
import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import { createCommentsClient } from "./client"
import { commentReads } from "./queries"

export function createCommentsRepository<App = BetterApp>() {
  return createRepository({
    reads: commentReads<App>(),
    workflow: createCommentsClient<App>
  }).endpoints((build) => ({
    createThread: build.mutation("createThread"),
    reply: build.mutation("reply")
  }))
}
```

For a client with a single `write(name, input)` method, use `dispatch<Writes<App>>(createSchedulingClient<App>)` as the
workflow. The write map supplies each operation's input and result types. A workflow endpoint must have a distinct name
from every shared read.

## Share workflow state

Keep server responses in the query cache. A feature with pending work, such as an upload or an optimistic edit, can wrap
its client factory in `perSession(createClient)` at module scope. The first call for a query cache creates the workflow
and supplies its options. Later calls reuse it. After `resetSession(client)`, the next call starts fresh.

Use `onFeatureReset` to clear pending work and `featureSignal` to cancel requests when a feature resets. A workflow that
calls `project` can publish an optimistic change with `publishPreview()`. It returns the signal to use for the write and
throws `ABORTED` if a subscriber resets the viewer while handling the preview.

When a view edits a continuous list, `updatePages(previous, list, "items")` splits it back into the loaded pages.
Replace `"items"` with the field that holds the rows. If the final cursor changes, the list starts a new window.

## Use a composed view

Features with composed views expose them on `repository.views`. Use a view when a screen needs several operations
together, such as a booking and the actions available to the viewer. Use the generated hook directly for a single
request.

```ts
import { createSchedulingRepository } from "@better-apps/scheduling/react"
import type { app } from "./server/app"

const scheduling = createSchedulingRepository<typeof app>()
export const { useListBookings, useCancelBooking } = scheduling
export const { useBooking } = scheduling.views
```
