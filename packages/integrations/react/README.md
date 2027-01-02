# @better-apps/react

Binds a [Better Apps](../../core/better-apps/README.md) client to React. Each provider supplies the client's TanStack
Query cache to [typed feature repositories](../../core/query/README.md#bind-react-hooks). Use `createHooks(repository)`
to bind a feature’s operations once at module scope. For example, `listDomains` becomes `useListDomains`.

## Usage

```tsx
import { BetterAppsProvider, useBetterApps } from "@better-apps/react"
import { createBetterAppsClient, type BetterAppsClient } from "better-apps/client"
import { notesHttp } from "./notes/http"
import type { app } from "./server/app"

const client = createBetterAppsClient<typeof app>({ http: { notes: notesHttp } })

export function App() {
  return (
    <BetterAppsProvider client={client}>
      <Notes />
    </BetterAppsProvider>
  )
}

function Notes() {
  const client = useBetterApps<BetterAppsClient<typeof app>>()
  // Call client.notes.add(...) from an event handler.
}
```

## Behavior

- `useBetterApps()` returns the provider's client, and throws without a provider.
- `useStore(store)` reads a store from `createStore` through `useSyncExternalStore`, so it works with server rendering
  and concurrent rendering.
- `useStore(store, select, isEqual)` re-renders only when the selection changes. The selection is cached per state, so a
  selector may build new objects; `isEqual` also keeps it across states that select equal values.

## Shared queries

Create a repository once, outside the component. Each hook uses the nearest provider’s client.

```tsx
import { createShortLinksRepository } from "@better-apps/short-links/react"
import type { app } from "./server/app"

export const { useListLinks, useCreateLink, useRemoveLink } = createShortLinksRepository<typeof app>()
```

Use `useListLinks({})` to load the first page and `fetchNextPage()` on its result for more. During render, capture
`const remove = useRemoveLink()`. In the click handler, call `remove.mutateAsync({ linkId })`.
[Feature repositories](../../core/query/README.md) describes shared reads, updates and permissions.

Feature authors can pass screen-level hooks as the second argument to `createHooks(repository, views)`. Callers access
these through `repository.views`. Scheduling and Webhooks use the following helpers inside their views.

- `useQueryRead(client, name, input)` subscribes while the view is mounted. It returns the query key, session number
  (`person`), current read and a refresh function. Pass `null` as the input to stop watching the query.
- `useQueryPage(client, key, cursor)` returns `hasMore` and `loadMore` for a paged read. Use the key from `useQueryRead`
  and the cursor from its data.
- `usePending(client.activity, ids)` returns a function. Call it without arguments to check whether any of the listed
  records have a pending write, or pass a record ID to check that record.

## Write errors

Use `const { run, refuse, clear, writeError } = useWriteError(recordId)` in a feature hook. Each
`run(() => client.save(input))` returns its own result or `null` on failure. Starting a new save clears the error. Only
the most recently started save can set `writeError`, even if an earlier request finishes later.

Call `refuse(error)` when local validation fails. Changing the record clears its error. Include the session in the key
or call `clear()` when the user signs out. Neither operation cancels the requests.
