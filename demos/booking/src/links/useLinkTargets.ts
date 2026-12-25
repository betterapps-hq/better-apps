import type { LinkSubjectType } from "../appTypes"
import { useEventTypes, useSeriesList } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { useViewer } from "../session/useViewer"

/** A page that a short link can open. */
export interface LinkTarget {
  subjectType: LinkSubjectType
  subjectId: string
  title: string
}

/** The booking pages an organization has now. */
export function useLinkTargets(): LinkTarget[] {
  const orgId = useViewer().organization.id
  const { eventTypes } = useEveryPage(useEventTypes({ orgId, limit: 100 }))
  const { series } = useEveryPage(useSeriesList({ orgId, limit: 100 }))
  return [
    ...eventTypes.map(({ id, title }) => ({ subjectType: "scheduling.eventType" as const, subjectId: id, title })),
    // Appointments that repeat are series too, and each of those is one guest's.
    ...series
      .filter(({ eventTypeId }) => eventTypeId === null)
      .map(({ id, title }) => ({ subjectType: "scheduling.series" as const, subjectId: id, title }))
  ]
}
