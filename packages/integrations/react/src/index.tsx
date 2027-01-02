import { queryClientFor } from "@better-apps/query"
import { QueryClientProvider } from "@tanstack/react-query"
import type { BetterAppsClient } from "better-apps/client"
import { createContext, useContext, type ReactNode } from "react"

export {
  usePendingWrites,
  createHooks,
  type Repository,
  type RepositoryHooks,
  type SubscriptionOptions
} from "./repository"
export { usePending } from "./usePending"
export { useQueryPage } from "./useQueryPage"
export { useQueryRead } from "./useQueryRead"
export { useStore } from "./useStore"
export { useWriteError } from "./useWriteError"

// TanStack observers bind to a client for their lifetime. A viewer change must remount them.
const identities = new WeakMap<object, number>()
let nextIdentity = 0
function identity(client: object) {
  let id = identities.get(client)
  if (id === undefined) {
    id = ++nextIdentity
    identities.set(client, id)
  }
  return id
}

const ClientContext = createContext<object | null>(null)

/** Makes a client from `createBetterAppsClient` available to the hooks below it. */
export function BetterAppsProvider({ client, children }: { client: object; children?: ReactNode }) {
  const cache = queryClientFor(client)
  return (
    <QueryClientProvider key={identity(cache)} client={cache}>
      <ClientContext.Provider value={client}>{children}</ClientContext.Provider>
    </QueryClientProvider>
  )
}

/**
 * The client from the nearest `BetterAppsProvider`. Pass its type, such as `BetterAppsClient<typeof app>`, to call
 * actions with their types.
 */
export function useBetterApps<Client extends object = BetterAppsClient>(): Client {
  const client = useContext(ClientContext)
  if (!client) {
    throw new Error("useBetterApps needs a BetterAppsProvider above it.")
  }
  return client as Client
}
