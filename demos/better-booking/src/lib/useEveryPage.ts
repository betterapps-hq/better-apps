import { useEffect } from "react"

/** What scheduling's lists have in common. */
interface PagedList {
  state: "idle" | "loading" | "ready" | "error"
  hasMore: boolean
  loadMore: () => Promise<void>
}

/** Loads a list's other pages too, where part of it would mislead, such as in a week of the calendar. */
export function useEveryPage<List extends PagedList>(list: List): List {
  const { state, hasMore, loadMore } = list
  // Each page that arrives draws the list again, and that asks for the next one. While one is on its way, it does nothing.
  useEffect(() => {
    if (state === "ready" && hasMore) {
      void loadMore()
    }
  })
  return list
}
