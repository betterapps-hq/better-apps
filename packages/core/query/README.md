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

Use `actions<Feature, App>(featureId)` for the feature's HTTP actions. Choose `read`, `list`, `subjects`, `write` or
`remove` for each operation. A bulk POST can be a read. Use `query`, `pages`, `mutation` and `command` for custom
workflows. Each mutation declares the keys it changes. An empty list means the workflow handles its own refresh or no
read is affected.

```ts
import { actions, createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { DomainsFeature } from "./feature"

export function createDomainsRepository<App = BetterApp>() {
  const { read, write } = actions<DomainsFeature, App>("domains")
  return createRepository({
    feature: "domains",
    endpoints: {
      listDomains: read("list"),
      setPrimaryDomain: write("setPrimary", () => [["domains"]])
    }
  })
}
```

In the React entry point, `createHooks(createDomainsRepository<typeof app>())` from `@better-apps/react` adds
`useListDomains` and `useSetPrimaryDomain`. The action definitions supply their argument and result types.

Keep permission rules, batching limits and which records a change affects in the feature. Let TanStack Query track
subscribers, pending requests, pages and mutation results.
