import type { DatabaseAdapter } from "@better-apps/core"
import { toSnakeCase } from "@better-apps/core"
import { BetterAppsError } from "./errors.js"
import type { Identity } from "./identity.js"

/** What's known about a piece of work, by name. */
export type TelemetryAttributes = Readonly<Record<string, string | number | boolean>>

/** One piece of work in the app's telemetry, while it goes on. */
export interface TelemetrySpan {
  /**
   * Adds what turns out during the work, such as the status code of an answer. Never pass what people write, names,
   * addresses or ids, since everyone who sees the app's monitoring sees these.
   */
  setAttributes(attributes: TelemetryAttributes): void
  /** Marks the work as failed when it doesn't throw, such as a request that was refused, with a short code for why. */
  fail(code: string): void
}

/**
 * Records a piece of a feature's own work in the app's telemetry, such as a request to another server, and returns what
 * the work does. `name` says what kind of work it is, and follows the feature's id, so `send` in webhooks is
 * `webhooks.send`. Without telemetry, it only does the work.
 */
export type Measure = <Result>(name: string, work: (span: TelemetrySpan) => Promise<Result>) => Promise<Result>

/** A metric with how long each piece of work took. */
export type DurationMetric = "better_apps.call.duration" | "better_apps.event.duration"

/** A span as the app's monitoring keeps it. */
export interface RecordedSpan {
  setAttributes(attributes: TelemetryAttributes): void
  /** Marks it as failed. Its `error.type` attribute says why. */
  setFailed(): void
  end(): void
}

/** Where the app's monitoring gets what Better Apps records. `openTelemetry` and `workersTracing` make one. */
export interface Telemetry {
  /** Does the work in a new span, inside the one that's active, and returns what the work does. It doesn't end the span. */
  startSpan<Result>(name: string, attributes: TelemetryAttributes, work: (span: RecordedSpan) => Result): Result
  /** Adds to a metric. Left out where there are none. */
  recordDuration?(metric: DurationMetric, seconds: number, attributes: TelemetryAttributes): void
}

/** What to record about a piece of work. */
interface Work {
  name: string
  /** What its span and its metric have in common, so only what has few different values. */
  attributes: TelemetryAttributes
  /** What only its span has. */
  details?: TelemetryAttributes | undefined
  metric?: DurationMetric | undefined
  /** Whether an error is an answer to whoever asked, such as that they can't see something, and nothing is broken. */
  isRefusal?: ((error: unknown) => boolean) | undefined
}

// Codes and classes are written by developers. Anything else could have been made of what somebody typed.
const codeLike = /^[\w.$-]{1,64}$/

/** An error's code, such as `NOT_FOUND`, or its class without one. Its message is never recorded. */
function toErrorType(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error
  }
  const { code } = error as { code?: unknown }
  return [code, error.name].find((name): name is string => typeof name === "string" && codeLike.test(name)) ?? "Error"
}

const isRefusal = (error: unknown) => error instanceof BetterAppsError && error.status < 500

const noSpan: TelemetrySpan = { setAttributes: () => undefined, fail: () => undefined }

const unrecorded: RecordedSpan = { setAttributes: () => undefined, setFailed: () => undefined, end: () => undefined }

/** How many rows a query found: a list of them, or one or none. */
function countOf(found: unknown): number {
  if (Array.isArray(found)) {
    return found.length
  }
  return found === null ? 0 : 1
}

/** Everything that Better Apps records. Without `telemetry`, it does the work and nothing else. */
export function createRecorder(telemetry: Telemetry | undefined, onError: (error: unknown) => void) {
  // The app's own monitoring is never a reason for its work to fail, or to say so for each query.
  let isReported = false
  const report = (error: unknown) => {
    if (!isReported) {
      isReported = true
      onError(error)
    }
  }
  const safely = (note: () => unknown) => {
    try {
      const noted = note()
      // A function that returns nothing may still be an `async` one, whose error would stop the server.
      if (noted instanceof Promise) {
        noted.catch(report)
      }
    } catch (error) {
      report(error)
    }
  }

  async function record<Result>(work: Work, run: (span: TelemetrySpan) => Promise<Result>): Promise<Result> {
    if (!telemetry) {
      return run(noSpan)
    }
    const { name, attributes, details, metric } = work
    const follow = async (span: RecordedSpan) => {
      const startedAt = performance.now()
      let errorType: string | undefined
      const fail = (type: string) => {
        errorType = type
        safely(() => span.setAttributes({ "error.type": type }))
      }
      try {
        return await run({
          setAttributes: (more) => safely(() => span.setAttributes(more)),
          fail: (code) => {
            fail(code)
            safely(() => span.setFailed())
          }
        })
      } catch (error) {
        fail(toErrorType(error))
        if (!work.isRefusal?.(error)) {
          safely(() => span.setFailed())
        }
        throw error
      } finally {
        safely(() => span.end())
        if (metric) {
          const seconds = (performance.now() - startedAt) / 1000
          const outcome: TelemetryAttributes = errorType === undefined ? {} : { "error.type": errorType }
          safely(() => telemetry.recordDuration?.(metric, seconds, { ...attributes, ...outcome }))
        }
      }
    }
    // The caller gets what the work itself came to, and the work is done once, whatever the monitoring does around it.
    const started: { work?: Promise<Result> } = {}
    try {
      const done: unknown = telemetry.startSpan(
        name,
        { ...attributes, ...details },
        (span) => (started.work ??= follow(span))
      )
      if (!started.work) {
        // It starts the work later, such as once it has loaded.
        await done
      } else if (done !== started.work) {
        void reportOther(done, started.work)
      }
    } catch (error) {
      await reportOther(Promise.reject(error), started.work)
    }
    return started.work ?? follow(unrecorded)
  }

  /** Reports an error of the monitoring's own, and not one of the work that it passes on. */
  async function reportOther(done: unknown, work: Promise<unknown> | undefined): Promise<void> {
    const [monitoring, own] = await Promise.allSettled([done, work])
    if (monitoring.status === "rejected" && !(own.status === "rejected" && own.reason === monitoring.reason)) {
      report(monitoring.reason)
    }
  }

  /** Records a call or a route, which refuse people for good reasons. */
  const recordRequest = async <Result>(work: Omit<Work, "isRefusal">, run: () => Promise<Result>) =>
    record({ ...work, isRefusal }, run)

  /** What `measure` is for a feature. */
  const measureFor =
    (feature: string): Measure =>
    async (name, work) =>
      record({ name: `${feature}.${name}`, attributes: { "better_apps.feature": feature } }, work)

  /** The adapter, with each of its calls recorded. */
  function recordDatabase(db: DatabaseAdapter): DatabaseAdapter {
    if (!telemetry) {
      return db
    }
    const tables = new Map(Object.entries(db.schema).map(([model, { modelName }]) => [model, toSnakeCase(modelName)]))
    const query = async <Result>(
      operation: string,
      { model, details }: { model: string | undefined; details?: TelemetryAttributes },
      run: (span: TelemetrySpan) => Promise<Result>
    ) => {
      const table = model === undefined ? undefined : (tables.get(model) ?? model)
      return record(
        {
          name: table === undefined ? operation : `${operation} ${table}`,
          attributes: { "db.operation.name": operation, ...(table !== undefined && { "db.collection.name": table }) },
          details
        },
        run
      )
    }
    const read = async <Result>(operation: string, model: string, run: () => Promise<Result>) =>
      query(operation, { model }, async (span) => {
        const rows = await run()
        span.setAttributes({ "db.response.returned_rows": countOf(rows) })
        return rows
      })
    /** The table that all the writes are to, if they're all to one. */
    const sharedModel = (operations: readonly { model: string }[]) => {
      const models = new Set(operations.map(({ model }) => model))
      return models.size === 1 ? [...models][0] : undefined
    }
    const recorded: Partial<DatabaseAdapter> = {
      create: async <T>(input: Parameters<DatabaseAdapter["create"]>[0]) =>
        query("create", { model: input.model }, async () => db.create(input)) as Promise<T>,
      createMany: async <T>(input: Parameters<DatabaseAdapter["createMany"]>[0]) =>
        query(
          "createMany",
          { model: input.model, details: { "db.operation.batch.size": input.data.length } },
          async () => db.createMany(input)
        ) as Promise<T[]>,
      findOne: async <T>(input: Parameters<DatabaseAdapter["findOne"]>[0]) =>
        read("findOne", input.model, async () => db.findOne(input)) as Promise<T | null>,
      findMany: async <T>(input: Parameters<DatabaseAdapter["findMany"]>[0]) =>
        read("findMany", input.model, async () => db.findMany(input)) as Promise<T[]>,
      count: async (input) => query("count", { model: input.model }, async () => db.count(input)),
      countGroups: async (input) => read("countGroups", input.model, async () => db.countGroups(input)),
      update: async <T>(input: Parameters<DatabaseAdapter["update"]>[0]) =>
        query("update", { model: input.model }, async () => db.update(input)) as Promise<T | null>,
      updateMany: async (input) => query("updateMany", { model: input.model }, async () => db.updateMany(input)),
      incrementOne: async <T>(input: Parameters<DatabaseAdapter["incrementOne"]>[0]) =>
        query("incrementOne", { model: input.model }, async () => db.incrementOne(input)) as Promise<T | null>,
      consumeOne: async <T>(input: Parameters<DatabaseAdapter["consumeOne"]>[0]) =>
        query("consumeOne", { model: input.model }, async () => db.consumeOne(input)) as Promise<T | null>,
      deleteMany: async (input) => query("deleteMany", { model: input.model }, async () => db.deleteMany(input)),
      batch: async (operations) =>
        query(
          "batch",
          { model: sharedModel(operations), details: { "db.operation.batch.size": operations.length } },
          async () => db.batch(operations)
        ),
      batchWith: async (input) => {
        const { queries, operations } = input
        return query(
          "batchWith",
          {
            // The app's own writes can be to any table.
            model: queries.length === 0 ? sharedModel(operations) : undefined,
            details: { "db.operation.batch.size": queries.length + operations.length }
          },
          async () => db.batchWith(input)
        )
      },
      withTransaction: (tx) => recordDatabase(db.withTransaction(tx))
    }
    return withOwn(db, recorded)
  }

  /** The sign-in adapter, with each question to its provider recorded. */
  function recordIdentity(identity: Identity): Identity {
    if (!telemetry) {
      return identity
    }
    const ask = async <Result>(
      question: string,
      run: () => Promise<Result>,
      details?: TelemetryAttributes
    ): Promise<Result> => record({ name: `identity.${question}`, attributes: {}, details }, run)
    const about = (userIds: readonly string[]) => ({ "better_apps.user_count": userIds.length })
    const recorded: Partial<Identity> = {
      getActor: async (request) => ask("getActor", async () => identity.getActor(request)),
      getActorsFor: async (userIds, orgId) =>
        ask("getActorsFor", async () => identity.getActorsFor(userIds, orgId), about(userIds)),
      // Features look at whether an adapter has the ones below.
      ...(identity.getUsers && {
        getUsers: async (userIds) => ask("getUsers", async () => identity.getUsers?.(userIds) ?? [], about(userIds))
      }),
      ...(identity.searchUsers && {
        searchUsers: async (query, options) =>
          ask("searchUsers", async () => identity.searchUsers?.(query, options) ?? [])
      }),
      ...(identity.listMembers && {
        listMembers: async (options) =>
          ask("listMembers", async () => identity.listMembers?.(options) ?? { userIds: [], hasMore: false })
      })
    }
    return withOwn(identity, recorded)
  }

  return { record, recordRequest, measureFor, recordDatabase, recordIdentity }
}

/** What `createRecorder` returns. */
export type Recorder = ReturnType<typeof createRecorder>

/** An object with some of its members replaced. The others are read when they're asked for, since some change. */
function withOwn<Target extends object>(target: Target, replaced: Partial<Target>): Target {
  const own = new Map<string | symbol, unknown>(Object.entries(replaced))
  return new Proxy(target, { get: (found, key) => own.get(key) ?? Reflect.get(found, key) })
}
