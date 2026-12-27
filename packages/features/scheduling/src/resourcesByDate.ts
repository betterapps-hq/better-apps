// What some dates of a series use instead of the series' own resources, such as another room on the day that the usual
// one is taken.
import type { Draft } from "./change.js"
import { unique } from "./engine.js"
import { refuseInput } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { requireResources } from "./resourceDays.js"

/** What someone picked for a date of a series, by its day. `undefined` when it uses what the series does. */
export type PickedFor = (day: string) => readonly string[] | undefined

const field = "resourcesByDate"

/**
 * Reads what someone picked for some dates, and refuses a day on which the series has none. Like the days that a series
 * leaves out, they're the ones that its rule gives.
 */
export async function readPicked(
  draft: Draft,
  asked: Parsed<"createEvent">[typeof field],
  { orgId, days }: { orgId: string; days: readonly string[] }
): Promise<PickedFor> {
  const picked = new Map(asked?.map(({ date, resourceIds }) => [date, resourceIds]))
  const missing = [...picked.keys()].find((day) => !days.includes(day))
  if (missing !== undefined) {
    refuseInput(`This series has no date on ${missing}.`, [field])
  }
  await requireResources(draft.engine, unique([...picked.values()].flat()), orgId, {
    known: draft.resources,
    path: [field]
  })
  return (day) => picked.get(day)
}
