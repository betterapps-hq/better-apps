// Runs the app's code for something that came in, and saves how that went.
import type { Config } from "./config.js"
import type { HandlingTools } from "./context.js"
import { NonRetryableError } from "./errors.js"
import { handleEvent } from "./handleEvent.js"
import { giveUp, handlingTimeMs, shownError, stillTaken, toReceivedEvent, waitOrGiveUp } from "./received.js"
import { toForwardedType, type Source } from "./resolveSources.js"
import { receivedEventModel, type ReceivedRow } from "./schema.js"
import { tidyText } from "./tidy.js"

/** The longest message of an error that the log keeps, in characters. */
const longestError = 1000

const messageOf = (error: unknown): string =>
  tidyText((error instanceof Error && error.message ? error.message : String(error)).slice(0, longestError))

/** Runs work until its time is over. `signal` says when that is, and nobody waits for work that goes on after it. */
async function withinTime(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("This took more than 5 minutes.")
      reject(error)
      controller.abort(error)
    }, handlingTimeMs)
  })
  try {
    await Promise.race([work(controller.signal), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Hands something on to the destinations of its organization that chose it. The same one is never handed on twice. */
const forward = async (config: Config, tools: HandlingTools, { id, source, type, ...row }: ReceivedRow) =>
  handleEvent(
    config,
    {
      id,
      feature: "webhooks",
      type: toForwardedType(source, type),
      data: row.payload,
      actor: null,
      author: null,
      silent: false,
      isRestricted: false,
      createdAt: row.createdAt,
      orgId: row.orgId,
      subjects: []
    },
    tools
  )

/** Handles something that the caller has taken. An error of the app's own goes to its `onError`, and it's tried again. */
export async function handleReceived(
  config: Config,
  tools: HandlingTools,
  source: Source,
  taken: ReceivedRow
): Promise<void> {
  const { db } = tools
  if (source.hasConnections !== (taken.connectionId !== null)) {
    // The code for an app's own service isn't written for what customers send, nor the other way around.
    return giveUp(tools, toReceivedEvent(taken), "This source has changed since this came in.")
  }
  let row = taken
  try {
    await withinTime(async (signal) => {
      if (source.getOrgId) {
        // Empty text is no organization either, as in every event.
        row = { ...taken, orgId: (await source.getOrgId({ event: taken, db })) || null }
        // Once the time is over, the next try can start at any moment, so this one does nothing more.
        signal.throwIfAborted()
      }
      if (source.forward) {
        await forward(config, tools, row)
      }
      signal.throwIfAborted()
      await source.handle?.({ event: row, db, signal })
    })
  } catch (error) {
    const seen = toReceivedEvent(row)
    if (error instanceof NonRetryableError) {
      return giveUp(tools, seen, messageOf(error))
    }
    tools.reportError(error)
    return waitOrGiveUp(tools, seen, { error: shownError(seen, messageOf(error)), since: new Date() })
  }
  await db.updateMany({
    model: receivedEventModel,
    where: stillTaken(row),
    update: { orgId: row.orgId, status: "handled", nextAttemptTime: null, error: null, handledAt: new Date() }
  })
}
