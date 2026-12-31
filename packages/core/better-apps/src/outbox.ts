import type { DatabaseAdapter, Row, WriteOperation, WriteResult } from "@better-apps/core"
import { appId } from "./app-events.js"
import { eventModel, type BetterAppsEvent, type EmitOptions } from "./events.js"
import type { BetterAppsFeature } from "./feature.js"
import type { Actor, Author } from "./identity.js"
import type { Run } from "./run.js"
import { createSubscribers } from "./subscribers.js"
import type { Recorder } from "./telemetry.js"
import { takeTurns } from "./turns.js"
import { reportingWaitUntil, type WaitUntil } from "./wait-until.js"

/** How a delivery run went. */
export interface DeliveryReport {
  /** Events every subscriber handled, now removed from the outbox. */
  delivered: number
  /** Events a subscriber failed on, left in the outbox to retry after a backoff. */
  failed: number
}

/** Options for a delivery run from a scheduled job. */
export interface DeliverOptions {
  /** The most events to deliver. The default is 100. */
  limit?: number | undefined
  /**
   * Whether the features do their own scheduled work too, such as retries. They do by default. Pass `false` right after
   * a transaction, when only its events have to go out, so nobody's page waits for that work.
   */
  scheduled?: boolean | undefined
  /**
   * Keeps what handlers hand it, and reports of failures, running after the run returns, such as a scheduled Worker's
   * `waitUntil`.
   */
  waitUntil?: ((promise: Promise<unknown>) => void) | undefined
}

/** Where an error the caller doesn't see came from. */
export interface ErrorContext {
  /** The feature's id, or `app` for the app's own events. */
  feature?: string | undefined
  action?: string | undefined
  /** The route whose handler, or work it kept running, failed. */
  route?: string | undefined
  event?: BetterAppsEvent | undefined
}

/** Who and when a scope's events are attributed to. */
export interface EventScope {
  actor: Actor | null
  author: Author | null
  now: Date
  silent: boolean
}

// A delivery holds an event this long, so a crashed run's events become available again.
const leaseMs = 5 * 60_000
const maxBackoffMs = 60 * 60_000
// Events emitted while delivering are delivered in the same run, up to this many, so a cycle of subscribers that keep
// emitting can't run forever. The rest wait for `deliverEvents`.
const maxDeliveriesPerRun = 1000

function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(attempts - 1, 0), maxBackoffMs)
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function toEvent(row: Row): BetterAppsEvent {
  return {
    id: String(row.id),
    feature: String(row.feature),
    type: String(row.type),
    data: row.data ?? null,
    actor: (row.actor ?? null) as Actor | null,
    author: (row.author ?? null) as Author | null,
    silent: row.silent === true,
    createdAt: row.createdAt as Date
  }
}

/** Writes events to the outbox in the same batch as the change that caused them, and delivers them once written. */
export function createOutbox({
  features,
  recorder,
  onError
}: {
  features: readonly BetterAppsFeature[]
  recorder: Recorder
  onError: (error: unknown, context: ErrorContext, waitUntil?: WaitUntil) => void
}) {
  const subscribers = createSubscribers(features)

  /** Leaves out the events that turn out to have nobody who wants them. It's asked right before they're written. */
  async function keepWanted(rows: Row[], { db, waitUntil }: Pick<Run, "db" | "waitUntil">) {
    const unwanted = await subscribers.findUnwanted(rows.map(toEvent), {
      db,
      reportError: (error, feature) => onError(error, { feature }, waitUntil)
    })
    return rows.filter((row) => !unwanted.has(String(row.id)))
  }

  /**
   * Collects one action's or subscriber's events. Its `db` adds them to the next `batch` or `batchWith`, so they commit
   * with the change, and `flush` writes any left over. `written` lists the ids that reached the outbox.
   */
  function track(
    feature: BetterAppsFeature,
    scope: EventScope,
    { db, waitUntil }: Pick<Run, "db" | "waitUntil">,
    { holdLater = false }: { holdLater?: boolean } = {}
  ) {
    const pending: Row[] = []
    const written: string[] = []
    // Events left for the next `deliverEvents`, which this run doesn't deliver once written.
    const later = new Set<string>()
    // With `holdLater`, a subscriber's later events wait to be written with its event's removal, so a delivery that
    // fails or crashes before then never leaves them behind to run twice.
    const held: Row[] = []
    const take = async () => {
      const rows = await keepWanted(pending.splice(0), { db, waitUntil })
      return { events: eventWrites(rows), ids: rows.map((row) => String(row.id)).filter((id) => !later.has(id)) }
    }
    const emit = (type: string, data: unknown, options?: EmitOptions) => {
      if (!feature.events || !Object.hasOwn(feature.events, type)) {
        throw new Error(
          feature.id === appId
            ? `The app doesn't declare a "${type}" event. Add it to the \`events\` of \`createBetterApps\`.`
            : `The "${feature.id}" feature doesn't declare a "${type}" event.`
        )
      }
      const due = options?.availableAt
      if (due !== undefined && !(due instanceof Date && Number.isFinite(due.getTime()))) {
        throw new TypeError(`The "${type}" event's \`availableAt\` must be a valid Date.`)
      }
      if (!subscribers.isHeard({ feature: feature.id, type })) {
        return
      }
      const row: Row = {
        id: crypto.randomUUID(),
        feature: feature.id,
        type,
        data: data ?? null,
        // Naming nobody leaves the actor out too, since either would say who it was.
        actor: options?.author === null ? null : scope.actor,
        author: options?.author === undefined ? scope.author : options.author,
        silent: scope.silent,
        createdAt: scope.now,
        availableAt: due ?? new Date(),
        attempts: 0
      }
      // An event with a due time is left for later, so this run doesn't deliver it, even once it's due.
      if (options?.later === true || due !== undefined) {
        later.add(String(row.id))
        if (holdLater) {
          held.push(row)
          return
        }
      }
      pending.push(row)
    }
    const batch = async (operations: readonly WriteOperation[]) => {
      const { events, ids } = await take()
      const results = await db.batch([...operations, ...events])
      written.push(...ids)
      return results.slice(0, operations.length)
    }
    const batchWith: DatabaseAdapter["batchWith"] = async ({ queries, operations }) => {
      const { events, ids } = await take()
      const isSaved = await db.batchWith({ queries, operations: [...operations, ...events] })
      if (isSaved) {
        written.push(...ids)
      }
      return isSaved
    }
    const own = new Map<string | symbol, unknown>(Object.entries({ batch, batchWith }))
    const scoped = new Proxy(db, {
      get: (target, key, receiver) => own.get(key) ?? Reflect.get(target, key, receiver)
    })
    const flush = async () => {
      const { events, ids } = await take()
      if (events.length > 0) {
        await db.batch(events)
        written.push(...ids)
      }
    }
    return { db: scoped, emit, flush, written, held }
  }

  /** Writes event rows, many with one createMany, so a bulk job's page of them takes a few statements. */
  function eventWrites(rows: readonly Row[]): WriteOperation[] {
    if (rows.length > 1) {
      return [{ type: "createMany", model: eventModel, data: rows }]
    }
    return rows.map((data) => ({ type: "create", model: eventModel, data }))
  }

  /**
   * Claims an event, runs its subscribers, and removes it once they all succeed. One that fails doesn't keep the event
   * from the others, and they all get it again when it's retried. Returns the events they emitted.
   */
  async function deliverOne(
    id: string,
    report: DeliveryReport,
    { run, canStart }: { run: Run; canStart: () => boolean }
  ): Promise<string[]> {
    const { db, identity, subjects, waitUntil } = run
    const now = new Date()
    const row = await db.incrementOne({
      model: eventModel,
      where: [
        { field: "id", value: id },
        { field: "availableAt", operator: "lte", value: now }
      ],
      increment: { attempts: 1 },
      set: { availableAt: new Date(now.getTime() + leaseMs) }
    })
    if (!row) {
      // Already delivered, or held by another run.
      return []
    }
    const event = toEvent(row)
    const emitted: string[] = []
    const later: Row[] = []
    const failures: unknown[] = []
    const reportError = (error: unknown) => onError(error, { feature: event.feature, event }, waitUntil)
    const fail = (error: unknown) => {
      failures.push(error)
      reportError(error)
    }
    for (const { feature, handle } of subscribers.handlersOf(event)) {
      const scope = track(
        feature,
        { actor: event.actor, author: event.author, now: new Date(), silent: event.silent },
        run,
        { holdLater: true }
      )
      try {
        await recorder.record(
          {
            name: `${feature.id} handles ${event.type}`,
            attributes: { "better_apps.feature": feature.id, "better_apps.event": event.type },
            details: { "better_apps.attempt": Number(row.attempts) },
            metric: "better_apps.event.duration"
          },
          async () => {
            await handle(event, {
              db: scope.db,
              identity,
              subjects,
              emit: scope.emit,
              waitUntil: reportingWaitUntil(waitUntil, reportError),
              canStart,
              measure: recorder.measureFor(feature.id)
            })
            await scope.flush()
          }
        )
        // A feature can handle the event twice, in `on` and in `onAny`, so its later events are counted across both.
        const before = later.filter((held) => held.feature === feature.id).length
        for (const [index, held] of scope.held.entries()) {
          later.push({ ...held, id: await continuationId(id, feature.id, before + index) })
        }
      } catch (error) {
        fail(error)
      } finally {
        emitted.push(...scope.written)
      }
    }
    if (failures.length === 0) {
      try {
        // Another run can have claimed the event after this one's lease ran out, and delivered it first.
        if (await finish(db, id, await keepWanted(later, run))) {
          report.delivered += 1
        }
        return emitted
      } catch (error) {
        fail(error)
      }
    }
    report.failed += 1
    const retryAt = new Date(Date.now() + backoffMs(Number(row.attempts)))
    const lastError = failures.map(messageOf).join("\n").slice(0, 1000)
    await db
      .update({ model: eventModel, where: [{ field: "id", value: id }], update: { availableAt: retryAt, lastError } })
      .catch(reportError)
    return emitted
  }

  /**
   * Removes a delivered event and writes the events its subscribers left for later, in one batch, so a retried delivery
   * writes them once. Returns whether this run removed the event.
   *
   * A delivery that outlives its lease can race a second run that claimed the same event. Their held events share ids,
   * derived from the event, so the second batch to commit fails on them and writes nothing. If the first run's held
   * events were already delivered and gone by then, the second batch goes through but removes no event, and its copies
   * are taken back at once.
   */
  async function finish(db: DatabaseAdapter, id: string, later: readonly Row[]): Promise<boolean> {
    const removal: WriteOperation = { type: "deleteMany", model: eventModel, where: [{ field: "id", value: id }] }
    let results: WriteResult[]
    try {
      results = await db.batch([...eventWrites(later), removal])
    } catch (error) {
      const gone = !(await db.findOne({ model: eventModel, where: [{ field: "id", value: id }], select: ["id"] }))
      if (later.length > 0 && gone) {
        return false
      }
      throw error
    }
    if (results.at(-1) !== 0) {
      return true
    }
    if (later.length > 0) {
      await db.deleteMany({
        model: eventModel,
        where: [{ field: "id", operator: "in", value: later.map((row) => String(row.id)) }]
      })
    }
    return false
  }

  /**
   * Delivers the given events, then any they cause, until the run can start nothing new. The rest wait for the next
   * one. It never throws; failures are reported through `onError`, whose reports are handed to `waitUntil` so they
   * aren't cut off when the run ends.
   */
  async function deliver(ids: readonly string[], run: Run): Promise<DeliveryReport> {
    const report: DeliveryReport = { delivered: 0, failed: 0 }
    const queue = [...ids]
    const letOthersIn = takeTurns()
    const canStart = run.startWork()
    for (let count = 0; queue.length > 0 && count < maxDeliveriesPerRun && canStart(); count += 1) {
      await letOthersIn()
      const id = queue.shift() as string
      try {
        queue.push(...(await deliverOne(id, report, { run, canStart })))
      } catch (error) {
        // The outbox itself couldn't be read or written. The event stays for the next run.
        report.failed += 1
        onError(error, {}, run.waitUntil)
      }
    }
    return report
  }

  /** Delivers events that are due: new ones a crash left behind, and failed ones whose backoff has passed. */
  async function deliverPending(run: Run, { limit = 100 }: Pick<DeliverOptions, "limit"> = {}) {
    if (!subscribers.isListening) {
      return { delivered: 0, failed: 0 }
    }
    const due = await run.db.findMany<{ id: string }>({
      model: eventModel,
      where: [{ field: "availableAt", operator: "lte", value: new Date() }],
      sortBy: [
        { field: "availableAt", direction: "asc" },
        { field: "id", direction: "asc" }
      ],
      limit,
      select: ["id"]
    })
    return deliver(
      due.map((row) => row.id),
      run
    )
  }

  return { isHeard: subscribers.isHeard, eventTypes: subscribers.eventTypes, track, deliver, deliverPending }
}

/**
 * The id of an event a subscriber left for later while handling another: the same for every delivery of that event, so
 * two runs delivering it at once can't both write it. It's shaped like a UUID, so it fits wherever event ids go.
 */
async function continuationId(eventId: string, feature: string, index: number): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${eventId} ${feature} ${index}`))
  const hex = [...new Uint8Array(digest).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}
