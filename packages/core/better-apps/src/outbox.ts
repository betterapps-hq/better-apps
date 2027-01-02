import type { DatabaseAdapter, Row, Where, WriteOperation } from "@better-apps/core"
import { appId } from "./app-events"
import { eventModel, type BetterAppsEvent, type EmitOptions } from "./events"
import type { BetterAppsFeature } from "./feature"
import type { Actor, Author } from "./identity"
import type { Run } from "./run"
import { createSubscribers } from "./subscribers"
import type { Recorder } from "./telemetry"
import { takeTurns } from "./turns"
import { reportingWaitUntil, type WaitUntil } from "./wait-until"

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
    // Commit a successful handler's deferred events with the retry list or the original event's removal.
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

  /** Claims an event, runs its pending handlers and returns the events they emitted. */
  async function deliverOne(
    id: string,
    report: DeliveryReport,
    { run, canStart }: { run: Run; canStart: () => boolean }
  ): Promise<string[]> {
    const { db, identity, subjects, waitUntil } = run
    const now = new Date()
    const leaseUntil = new Date(now.getTime() + leaseMs)
    const row = await db.incrementOne<Row & { retryFor?: string[] | null }>({
      model: eventModel,
      where: [
        { field: "id", value: id },
        { field: "availableAt", operator: "lte", value: now }
      ],
      increment: { attempts: 1 },
      set: { availableAt: leaseUntil }
    })
    if (!row) {
      // Already delivered, or held by another run.
      return []
    }
    // Claiming increments attempts atomically. Once another worker takes over, our writes must match no rows.
    const attempt = Number(row.attempts)
    const claim = [
      { field: "id", value: id },
      { field: "attempts", value: attempt }
    ]
    const event = toEvent(row)
    const emitted: string[] = []
    const later: Row[] = []
    const handlers = subscribers.handlersOf(event)
    const pending = row.retryFor ? new Set(row.retryFor) : null
    const failures = new Map<string, unknown>()
    const reportError = (error: unknown) => onError(error, { feature: event.feature, event }, waitUntil)
    const fail = (handlerId: string, error: unknown) => {
      failures.set(handlerId, error)
      reportError(error)
    }
    for (const { id: handlerId, feature, handle } of handlers) {
      if (pending && !pending.delete(handlerId)) {
        continue
      }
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
            details: { "better_apps.attempt": attempt },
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
        later.push(...scope.held)
      } catch (error) {
        fail(handlerId, error)
      } finally {
        emitted.push(...scope.written)
      }
    }
    for (const missing of pending ?? []) {
      fail(
        missing,
        new Error(`Event handler "${missing}" is missing. Restore it to resume delivery of "${event.type}".`)
      )
    }

    const retry = (retryFor: string[], errors: unknown[]) => ({
      retryFor,
      availableAt: new Date(Date.now() + backoffMs(attempt)),
      lastError: errors.map(messageOf).join("\n").slice(0, 1000)
    })
    try {
      const update = failures.size ? retry([...failures.keys()], [...failures.values()]) : undefined
      const saved = await finish(db, claim, await keepWanted(later, run), update)
      if (update) {
        report.failed += 1
      } else if (saved) {
        report.delivered += 1
      }
    } catch (error) {
      reportError(error)
      report.failed += 1
      // Replay after a rollback. If the database committed but the response was lost, it already replaced the lease.
      const original = row.retryFor ?? handlers.map((handler) => handler.id)
      const update = retry(original, [...failures.values(), error])
      const where = [...claim, { field: "availableAt", value: leaseUntil }]
      await db.update({ model: eventModel, where, update }).catch(reportError)
    }
    return emitted
  }

  /** The first write decides the batch, so only the worker that still owns the lease can publish follow-ups. */
  async function finish(
    db: DatabaseAdapter,
    claim: readonly Where[],
    later: readonly Row[],
    update?: Row
  ): Promise<boolean> {
    const transition: WriteOperation = update
      ? { type: "updateMany", model: eventModel, where: claim, update }
      : { type: "deleteMany", model: eventModel, where: claim }
    if (later.length === 0) {
      const [changed] = await db.batch([transition])
      return changed === 1
    }
    return db.batchWith({ queries: [], operations: [transition, ...eventWrites(later)] })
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
    const where: Where[] = [{ field: "availableAt", operator: "lte", value: new Date() }]
    // A deployment may have removed every listener. Report pending retries and leave new events alone.
    if (!subscribers.isListening) {
      where.push({ field: "attempts", operator: "gt", value: 0 })
    }
    const due = await run.db.findMany<{ id: string }>({
      model: eventModel,
      where,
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
