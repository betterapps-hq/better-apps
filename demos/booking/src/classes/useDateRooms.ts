import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { uniq, without } from "es-toolkit"
import type { App } from "../appTypes"
import { useEvents } from "../lib/scheduling"
import type { Overlap } from "../lib/warnOverlaps"
import { theRoom } from "../locations/roomNames"
import { alerts } from "../ui"
import { isShared, usualRoom, type RoomChoice, type RoomPlan } from "./roomPlan"

/** Gives a class's dates the rooms they were planned in, once the class has the one that most of them are in. */
export function useDateRooms() {
  const client = useBetterApps<BetterAppsClient<App>>()
  const { update } = useEvents(null)

  async function datesOf(seriesId: string, from: Date) {
    const all: { id: string; startTime: string }[] = []
    let cursor: string | undefined
    do {
      const page = await client.scheduling.listEvents({ seriesId, from: from.toISOString(), limit: 100, cursor })
      all.push(...page.events)
      cursor = page.cursor ?? undefined
    } while (cursor)
    return all
  }

  /** Puts a date in the first of some rooms that's free then, and says whether there was one. */
  async function placeIn(eventId: string, roomIds: readonly string[]): Promise<boolean> {
    const [roomId, ...others] = roomIds
    return roomId
      ? (await update({ id: eventId }, { resourceIds: [roomId] })) !== null || placeIn(eventId, others)
      : false
  }

  return async (seriesId: string, plan: RoomPlan, { picked, others }: RoomChoice, overlaps: readonly Overlap[]) => {
    const usual = usualRoom(plan)
    const clashing = overlaps.flatMap(({ resourceId, forEventId }) => (resourceId === usual?.id ? [forEventId] : []))
    const [first] = plan.dates
    if (!usual || !first || (!isShared(plan) && !clashing.length)) {
      return
    }
    let left = 0
    // One after another, because they're all changes to the same class.
    for (const { id, startTime } of await datesOf(seriesId, first.date.start)) {
      const planned = plan.dates.find(({ date }) => date.start.getTime() === new Date(startTime).getTime())
      if (!planned?.room) {
        continue
      }
      const { room, isKept } = planned
      if (room === usual) {
        // Someone can have taken it since the host looked.
        if (clashing.includes(id) && !isKept) {
          left += Number(!(await placeIn(id, without([picked, ...others], usual.id))))
        }
      } else if (isKept) {
        await update({ id }, { resourceIds: [room.id], allowConflicts: true })
      } else {
        left += Number(!(await placeIn(id, without(uniq([room.id, picked, ...others]), usual.id))))
      }
    }
    if (left) {
      alerts.warning({
        id: "other-rooms",
        title: `Another room was just taken, so some dates are still in ${theRoom(usual)}. Open them to change that.`
      })
    }
  }
}
