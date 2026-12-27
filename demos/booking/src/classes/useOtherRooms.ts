import { uniq } from "es-toolkit"
import { useEvents } from "../lib/scheduling"
import type { Overlap } from "../lib/warnOverlaps"
import { theRoom } from "../locations/roomNames"
import { alerts } from "../ui"
import type { RoomChoice, RoomPlan } from "./roomPlan"

/** Gives the dates on which a class's room isn't free one of the others, once the class is saved. */
export function useOtherRooms() {
  const { update } = useEvents(null)

  /** Puts a date in the first of some rooms that's free then, and says whether there was one. */
  async function placeIn(eventId: string, roomIds: readonly string[]): Promise<boolean> {
    const [roomId, ...others] = roomIds
    return roomId
      ? (await update({ id: eventId }, { resourceIds: [roomId] })) !== null || placeIn(eventId, others)
      : false
  }

  return async ({ picked }: RoomPlan, { others, kept }: RoomChoice, overlaps: readonly Overlap[]) => {
    if (!picked || !others.length) {
      return
    }
    const inTheWay = overlaps.filter(({ resourceId }) => resourceId === picked.id)
    let left = 0
    for (const eventId of uniq(inTheWay.flatMap(({ forEventId }) => forEventId ?? []))) {
      // One after another, because they're all changes to the same class.
      left += Number(!(await placeIn(eventId, others)))
    }
    if (left > kept.length) {
      alerts.warning({
        id: "other-rooms",
        title: `Another room was just taken, so some dates are still in ${theRoom(picked)}. Open them to change that.`
      })
    }
  }
}
