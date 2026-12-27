import { useBetterApps } from "@better-apps/react"
import { useRouter } from "@tanstack/react-router"
import type { BetterAppsClient } from "better-apps/client"
import type { App } from "../appTypes"
import type { HoursChange } from "../availability/hoursForm"
import { useAction } from "../lib/useAction"
import type { Location } from "../server/locations"
import type { OpeningHours } from "./openingHours"

/**
 * Changes when a building is open. Scheduling keeps its hours, so its rooms follow at once. Both ways of saving give
 * back whether it's saved, and `done` is what the page then says.
 */
export function useSaveHours({ id: scheduleId }: Location["schedule"]) {
  const { scheduling } = useBetterApps<BetterAppsClient<App>>()
  const router = useRouter()
  const { writeError, run } = useAction()

  async function save(change: () => Promise<unknown>, done: string): Promise<boolean> {
    const isSaved = await run(change, done)
    if (isSaved) {
      await router.invalidate()
    }
    return isSaved
  }

  const saveWeek = async (week: Pick<OpeningHours, "timeZone" | "hours">, done: string) =>
    save(async () => scheduling.updateSchedule({ scheduleId, ...week }), done)

  /**
   * Changes the days that differ. They're saved as one list, so this starts from the ones there are now: someone else may
   * have added one since the page was opened.
   */
  const saveDays = async (change: (days: readonly HoursChange[]) => HoursChange[], done: string) =>
    save(async () => {
      const { schedule } = await scheduling.getSchedule({ scheduleId })
      await scheduling.updateSchedule({ scheduleId, overrides: change(schedule.overrides) })
    }, done)

  return { writeError, saveWeek, saveDays }
}
