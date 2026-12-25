import { useComments } from "@better-apps/comments/react"
import { useSyncExternalStore } from "react"
import type { App } from "../appTypes"
import type { Thread } from "./usePageComments"

/** Whether what's said in each of these threads has loaded, or failed to. */
export function useAreLoaded(threads: readonly Thread[]): boolean {
  const { store } = useComments<App>()

  function areLoaded() {
    const { threadComments } = store.getSnapshot()
    return threads.every(({ id }) => ["ready", "error"].includes(threadComments[id]?.state ?? "loading"))
  }

  return useSyncExternalStore(store.subscribe, areLoaded, () => false)
}
