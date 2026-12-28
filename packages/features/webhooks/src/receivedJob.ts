// The scheduled job's part in what came in: later tries, and what waits for a source that's gone.
import type { DatabaseAdapter } from "better-apps"
import { each } from "./each.js"
import { handleReceived } from "./handleReceived.js"
import { takeDue, withoutPayload } from "./received.js"
import type { ReceivedEvent } from "./records.js"
import type { Source } from "./resolveSources.js"
import { receivedEventModel } from "./schema.js"
import type { Run } from "./turn.js"
import { hasTime, is, isAfter, isUntil } from "./where.js"

/** How many events of one source are handled at the same time. */
const handledAtOnce = 5
/** How many are read at a time. */
const pageSize = 50

/** Handles what's due for one source, what waits longest first, until nothing is or the time is over. */
async function handleDue({ config, tools, canStart }: Run, source: Source): Promise<void> {
  const broken = new Set<string>()
  while (canStart()) {
    const due = await tools.db.findMany<ReceivedEvent>({
      model: receivedEventModel,
      where: [
        is("source", source.name),
        isUntil("nextAttemptTime", new Date()),
        ...(broken.size > 0 ? [{ field: "id", operator: "not_in", value: [...broken] } as const] : [])
      ],
      sortBy: { field: "nextAttemptTime", direction: "asc" },
      limit: pageSize,
      ...withoutPayload
    })
    if (due.length === 0) {
      return
    }
    await each(due, handledAtOnce, async (seen) => {
      if (!canStart()) {
        return
      }
      try {
        const taken = await takeDue(tools, seen)
        if (taken) {
          await handleReceived(config, tools, source, taken)
        }
      } catch (error) {
        // How it went couldn't be saved. The others still get their turn, and this one waits for the next run.
        broken.add(seen.id)
        tools.reportError(error)
      }
    })
  }
}

/** The sources that have anything in the log, each found with one look at the index. */
async function* sourcesInLog(db: DatabaseAdapter): AsyncGenerator<string> {
  let last = ""
  for (;;) {
    const [next] = await db.findMany<{ source: string }>({
      model: receivedEventModel,
      where: [isAfter("source", last)],
      sortBy: { field: "source", direction: "asc" },
      limit: 1,
      select: ["source"]
    })
    if (!next) {
      return
    }
    last = next.source
    yield last
  }
}

/** Says once an hour that events wait for a source that isn't in the code. Nothing handles those, so somebody has to know. */
async function reportStrays({ config, tools }: Run): Promise<void> {
  if (new Date().getUTCMinutes() !== 0) {
    return
  }
  for await (const source of sourcesInLog(tools.db)) {
    if (config.sources.has(source)) {
      continue
    }
    const waiting = await tools.db.findOne({
      model: receivedEventModel,
      where: [is("source", source), hasTime("nextAttemptTime")],
      select: ["id"]
    })
    if (waiting) {
      tools.reportError(new Error(`Webhooks from "${source}" are waiting, but there's no such source in the code.`))
    }
  }
}

/** Handles what's due. Each source is on its own, so one with much to do or that fails doesn't hold up the others. */
export async function handleReceivedDue(run: Run): Promise<void> {
  const safely = async (work: Promise<void>) => work.catch(run.tools.reportError)
  await Promise.all([
    ...[...run.config.sources.values()].map(async (source) => safely(handleDue(run, source))),
    safely(reportStrays(run))
  ])
}
