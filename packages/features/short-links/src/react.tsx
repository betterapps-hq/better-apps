import { createHooks, type Repository } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import { useCallback } from "react"
import { linkList, type AppLinkSubjectType, type LinkFilter } from "./linkList"
import { createShortLinksRepository as defineRepository } from "./query"

function views<App>() {
  type Subject = AppLinkSubjectType<App>
  return { useLinks: useLinks<Subject> }
}

export type ShortLinksRepository<App = BetterApp> = Repository<
  ReturnType<typeof defineRepository<App>>["endpoints"]
> & { views: ReturnType<typeof views<App>> }

export function createShortLinksRepository<App = BetterApp>(): ShortLinksRepository<App> {
  return createHooks(defineRepository<App>(), views<App>())
}

export const shortLinksRepository: ShortLinksRepository = /* @__PURE__ */ createShortLinksRepository()

export * from "./linkList"

/** Flatten the loaded pages and restore dates for display. */
function useLinks<SubjectType extends string = string>(filter: LinkFilter<SubjectType> = {}) {
  const { data, error, isPending, refetch, fetchNextPage } = shortLinksRepository.useListLinks(filter)
  // Screens depend on these callbacks to refresh on visibility and load additional pages.
  const reload = useCallback(async () => {
    await refetch({ throwOnError: true, cancelRefetch: false })
  }, [refetch])
  const loadMore = useCallback(async () => {
    await fetchNextPage({ throwOnError: true, cancelRefetch: false })
  }, [fetchNextPage])
  return { ...linkList(data, error, isPending), reload, loadMore }
}
