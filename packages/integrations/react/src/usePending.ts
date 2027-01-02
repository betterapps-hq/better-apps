import type { QueryState, Store } from "better-apps/client"
import { useCallback } from "react"
import { useStore } from "./useStore.js"

/** Checks one record by id, or any of the records in this view when called without an id. */
export function usePending(store: Store<QueryState>, ids: readonly string[]) {
  const pending = useStore(store, (state) => state.pending)
  const hasPending = ids.some((id) => pending.includes(id))
  return useCallback((id?: string) => (id === undefined ? hasPending : pending.includes(id)), [hasPending, pending])
}
