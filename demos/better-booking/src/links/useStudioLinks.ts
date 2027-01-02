import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
import { useEffect } from "react"
import { shortLinksRepository } from "../repositories"

/** Fewer than this many links, and the next page loads by itself. */
const atLeast = 20

const shared = { owner: "org" } as const

/**
 * The links an organization shares. The ones in guests' emails belong to it too, and each opens one person's booking, so
 * they're left out.
 */
export function useStudioLinks() {
  const { links: all, cursor, state, loadMore, ...rest } = shortLinksRepository.views.useLinks(shared)
  const links = all.filter(
    ({ target }) => target.type !== "subject" || target.subjectType !== schedulingSubjectTypes.booking
  )
  const needsMore = state === "ready" && cursor !== null && links.length < atLeast

  useEffect(() => {
    if (needsMore) {
      void loadMore()
    }
  }, [needsMore, cursor, loadMore])

  return {
    ...rest,
    links,
    cursor,
    state,
    loadMore,
    refresh: rest.reload
  }
}
