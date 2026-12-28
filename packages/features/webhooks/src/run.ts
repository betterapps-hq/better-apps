import type { Config } from "./config.js"
import type { HandlingTools, Tools } from "./context.js"
import { destinationModel, type DestinationRow } from "./schema.js"
import { secondMs } from "./times.js"
import { is } from "./where.js"

/** A run of the scheduled job, or a queue's turn right after an event. */
export type Run = {
  config: Config
  tools: HandlingTools
  /** Whether there's time to start something new, and the platform allows more requests. */
  canStart: () => boolean
  /** Has the run send nothing more, once the platform allows no more requests. */
  stop: () => void
}

/** How long a turn starts new work, so one with much waiting doesn't keep the others from theirs. */
export const longestTurnMs = 5 * secondMs

/** When to look at a destination again: `null` when nothing waits, or `unknown` when somebody else has said so. */
export type Next = Date | null | "unknown"

/** A destination as it is now, or `null` once it's paused, disabled or removed. */
export const findEnabled = async ({ db }: Tools, id: string): Promise<DestinationRow | null> =>
  db.findOne<DestinationRow>({
    model: destinationModel,
    where: [is("id", id), is("status", "enabled")]
  })
