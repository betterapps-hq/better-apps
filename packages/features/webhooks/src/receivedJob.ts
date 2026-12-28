// The scheduled job's part in what came in: later tries, and what waits for a source that's gone.
import type { DatabaseAdapter } from "better-apps"
import { handleReceived } from "./handleReceived.js"
import { customerOf, isStillConnected, takeDue, withoutPayload } from "./received.js"
import type { ReceivedEvent } from "./records.js"
import type { Source } from "./resolveSources.js"
import { receivedEventModel } from "./schema.js"
import type { Run } from "./turn.js"
import { hasTime, is, isAfter, isNotIn, isUntil } from "./where.js"

/** How many events of one source are handled at the same time, and how many of those from one customer. */
const handledAtOnce = 5
const handledOfOneCustomer = 2
/** How many are read at a time. */
const pageSize = 50

/** Picks what's due for one source, what waits longest first, and passes over the customers that have enough going. */
function createPicker({ tools: { db }, canStart }: Run, source: Source) {
  const going = new Map<string, number>()
  const broken = new Set<string>()
  let due: ReceivedEvent[] = []
  let loading: Promise<string[]> | undefined

  const isFull = (customer: string) => (going.get(customer) ?? 0) >= handledOfOneCustomer
  /** The app's own services aren't in `going`, so they can have all the places. */
  const hasPlace = (seen: ReceivedEvent) => !isFull(customerOf(seen) ?? "")
  const count = (seen: ReceivedEvent, change: number) => {
    const customer = customerOf(seen)
    if (customer !== null) {
      going.set(customer, (going.get(customer) ?? 0) + change)
    }
  }
  /** Reads what's due, and returns the customers that it passed over. */
  const load = async () => {
    const full = [...going.keys()].filter(isFull)
    due = await db.findMany<ReceivedEvent>({
      model: receivedEventModel,
      where: [
        is("source", source.name),
        isUntil("nextAttemptTime", new Date()),
        isStillConnected,
        ...(broken.size > 0 ? [isNotIn("id", [...broken])] : []),
        // A customer is an organization, or a connection in an app without those.
        ...(full.length > 0
          ? [
              { anyOf: [[isNotIn("orgId", full)], [is("orgId", null)]] },
              { anyOf: [[isNotIn("connectionId", full)], [is("connectionId", null)]] }
            ]
          : [])
      ],
      sortBy: { field: "nextAttemptTime", direction: "asc" },
      limit: pageSize,
      ...withoutPayload
    })
    return full
  }

  return {
    async pick(): Promise<ReceivedEvent | null> {
      while (canStart()) {
        const index = due.findIndex(hasPlace)
        const [picked] = index === -1 ? [] : due.splice(index, 1)
        if (picked) {
          // Counted at once, since others pick before the work on this one starts.
          count(picked, 1)
          return picked
        }
        loading ??= load().finally(() => {
          loading = undefined
        })
        const passedOver = await loading
        // A customer can have got a place back while this was read, and then nobody else looks for what it has waiting.
        if (due.length === 0 && passedOver.every(isFull)) {
          return null
        }
      }
      return null
    },
    /** Says that one is done. With `isBroken`, this run leaves it alone from now on. */
    finish(seen: ReceivedEvent, { isBroken }: { isBroken: boolean }) {
      count(seen, -1)
      if (isBroken) {
        broken.add(seen.id)
      }
    }
  }
}

/** Handles what's due for one source until nothing is or the time is over. */
async function handleDue(run: Run, source: Source): Promise<void> {
  const { config, tools } = run
  const picker = createPicker(run, source)
  const work = async () => {
    for (let seen = await picker.pick(); seen; seen = await picker.pick()) {
      let isBroken = false
      try {
        const taken = await takeDue(tools, seen)
        if (taken) {
          await handleReceived(config, tools, source, taken)
        }
      } catch (error) {
        // How it went couldn't be saved. The others still get their turn, and this one waits for the next run.
        isBroken = true
        tools.reportError(error)
      }
      picker.finish(seen, { isBroken })
    }
  }
  await Promise.all(Array.from({ length: handledAtOnce }, work))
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
