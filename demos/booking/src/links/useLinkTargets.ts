import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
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
  // Appointments that repeat are series too, and each of those is one guest's.
  const { series } = useEveryPage(useSeriesList({ orgId, hasEventType: false, limit: 100 }))
  return [
    ...eventTypes.map(({ id, title }) => ({ subjectType: schedulingSubjectTypes.eventType, subjectId: id, title })),
    ...series.map(({ id, title }) => ({ subjectType: schedulingSubjectTypes.series, subjectId: id, title }))
  ]
}
