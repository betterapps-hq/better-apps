import { useEventTypes, useSeriesList } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { useViewer } from "../session/useViewer"

/** What each room is for: the classes that have dates left in it, and the lessons that are given there. */
export function useRoomUses(now: Date): (roomId: string) => string[] {
  const orgId = useViewer().organization.id
  const { eventTypes } = useEveryPage(useEventTypes({ orgId, limit: 100 }))
  const { series } = useEveryPage(useSeriesList({ orgId, hasEventType: false, limit: 100 }))
  const classes = series.filter(({ lastStartTime }) => new Date(lastStartTime) > now)
  return (roomId) =>
    [...classes, ...eventTypes].filter(({ resourceIds }) => resourceIds.includes(roomId)).map(({ title }) => title)
}
