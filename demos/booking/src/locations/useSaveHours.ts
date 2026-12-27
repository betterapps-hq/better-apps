import { useBetterApps } from "@better-apps/react"
import { useRouter } from "@tanstack/react-router"
import type { BetterAppsClient } from "better-apps/client"
import type { App } from "../appTypes"
import { useAction } from "../lib/useAction"
import type { Location } from "../server/locations"
import type { OpeningHours } from "./openingHours"

/** Changes when a building is open. Scheduling keeps its hours, so its rooms follow at once. */
export function useSaveHours({ id }: Location["schedule"]) {
  const client = useBetterApps<BetterAppsClient<App>>()
  const router = useRouter()
  const { writeError, run } = useAction()

  /** Gives back whether they're saved. */
  async function save(hours: Partial<OpeningHours>, done: string): Promise<boolean> {
    const isSaved = await run(() => client.scheduling.updateSchedule({ scheduleId: id, ...hours }), done)
    if (isSaved) {
      await router.invalidate()
    }
    return isSaved
  }

  return { writeError, save }
}
