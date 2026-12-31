import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
import { useLinks } from "@better-apps/short-links/react"
import { useEffect } from "react"
import type { LinkSubjectType } from "../appTypes"

/** Fewer than this many links, and the next page loads by itself. */
const atLeast = 20

const shared = { owner: "org" } as const

/**
 * The links an organization shares. The ones in guests' emails belong to it too, and each opens one person's booking, so
 * they're left out.
 */
export function useStudioLinks() {
  const { links: all, cursor, state, loadMore, ...rest } = useLinks<LinkSubjectType>(shared)
  const links = all.filter(
    ({ target }) => target.type !== "subject" || target.subjectType !== schedulingSubjectTypes.booking
  )
  const needsMore = state === "ready" && cursor !== null && links.length < atLeast

  useEffect(() => {
    if (needsMore) {
      void loadMore()
    }
  }, [needsMore, cursor, loadMore])

  return { ...rest, links, cursor, state, loadMore, refresh: async () => rest.client.load(shared) }
}

export type StudioLinks = ReturnType<typeof useStudioLinks>
