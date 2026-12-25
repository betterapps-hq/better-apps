import { changeSeries, logSeries, settleSeries } from "./change.js"
import type { Config } from "./config.js"
import { engineOf, type Context } from "./engine.js"
import type { Parsed } from "./inputs.js"
import { isWaitingForTime, refuse } from "./notice.js"
import { setSeriesTimer } from "./series.js"
import type { ShownSeries } from "./seriesAccess.js"
import { changeOpened, endDates, isOn, readReached, tellCancelled } from "./seriesDates.js"
import { stopPlan } from "./seriesTimes.js"

/** Cancels every date of a series that's ahead, or those from one of them on, and ends its rule there. */
export async function cancelSeries(
  config: Config,
  context: Context,
  asked: Parsed<"cancelSeries">
): Promise<ShownSeries> {
  const engine = engineOf(config, context)
  return changeOpened(
    engine,
    "cancelSeries",
    asked,
    config.inputs.cancelSeries,
    async (draft, { loaded, directory }, { fromEventId, reason = null }) => {
      const { series } = loaded
      const { dates, from } = await readReached(engine, series, fromEventId)
      const plan = stopPlan(series, from)
      const waiting = dates.filter(isWaitingForTime)
      const ending = dates.filter((date) => isOn(date) || waiting.includes(date))
      if (ending.length === 0 && !plan) {
        return dates.length === 0 && series.status === "scheduled"
          ? refuse({ code: "CLOSED", message: "Every date of this has started, so it can't be cancelled." })
          : {}
      }
      endDates(draft, ending, reason)
      if (plan) {
        changeSeries(draft, series, plan)
      }
      logSeries(draft, series, "cancelled")
      setSeriesTimer(draft, series)
      await settleSeries(draft)
      const ids = waiting.map(({ event }) => event.id)
      await tellCancelled(draft, { loaded, directory, reason }, ending, ids)
      return {}
    }
  )
}
