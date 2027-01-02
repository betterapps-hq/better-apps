import type { BetterAppsClient } from "better-apps/client"
import { createContext, useContext, type ReactNode } from "react"

export { usePending } from "./usePending.js"
export { useQueryPage } from "./useQueryPage.js"
export { useQueryRead } from "./useQueryRead.js"
export { useStore } from "./useStore.js"
export { useWriteError } from "./useWriteError.js"

const ClientContext = createContext<object | null>(null)

/** Makes a client from `createBetterAppsClient` available to the hooks below it. */
export function BetterAppsProvider({ client, children }: { client: object; children?: ReactNode }) {
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>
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
