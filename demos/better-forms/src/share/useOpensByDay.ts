import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { useEffect, useState } from "react"
import type { App } from "../appTypes"
import type { DayAmount } from "../components/DayBars"
import { useDates } from "../lib/useDates"
import { useNow } from "../lib/useNow"
import type { FormLink } from "./useFormLinks"

/** How many days the bars show, today included. */
const shownDays = 9

/** How often a short link was opened on each of the last days, or `null` while that isn't known. */
export function useOpensByDay({ id, opened }: Pick<FormLink, "id" | "opened">): DayAmount[] | null {
  const client = useBetterApps<BetterAppsClient<App>>()
  const dates = useDates()
  const now = useNow()
  const { timeZone } = dates
  const [from, to] = [dates.keyBefore(now, shownDays - 1), dates.dayKey(now)]
  const [found, setFound] = useState<{ id: string; days: { date: string; clicks: number }[] } | null>(null)

  // Reads them again once it was opened more often, too.
  useEffect(() => {
    const asked = new AbortController()
    client.shortLinks
      .clicksByDay({ linkId: id, from, to, timeZone }, { signal: asked.signal })
      .then(({ days }) => setFound({ id, days }))
      // Without them, the page shows everything else.
      .catch(() => undefined)
    return () => asked.abort()
  }, [client, id, opened, from, to, timeZone])

  return found?.id === id ? found.days.map(({ date, clicks }) => ({ date: dates.dayOf(date), amount: clicks })) : null
}
