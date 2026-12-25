import { useViewer } from "../session/useViewer"
import { useEventTypes, useSeriesList } from "./scheduling"

/** The places an organization's event types and classes are at. */
export function usePlaces(): string[] {
  const orgId = useViewer().organization.id
  const { eventTypes } = useEventTypes({ orgId, limit: 100 })
  const { series } = useSeriesList({ orgId, limit: 100 })
  const places = [...eventTypes, ...series].flatMap(({ data }) => data?.place || [])
  return [...new Set(places)]
}
