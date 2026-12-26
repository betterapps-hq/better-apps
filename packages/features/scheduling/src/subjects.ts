import type { Actor, SubjectContext, SubjectDefinition } from "better-apps"
import { seenBookings, seenEvents, seenSeries } from "./access.js"
import type { Config } from "./config.js"
import { findIn, isPresent, readVerifiedEmail, unique, type Engine } from "./engine.js"
import { seenEventTypes } from "./eventTypes.js"
import {
  attendeeModel,
  eventModel,
  eventTypeModel,
  seriesModel,
  type AttendeeRow,
  type EventRow,
  type EventTypeRow,
  type SeriesRow
} from "./schema.js"
import { schedulingSubjectTypes } from "./subjectTypes.js"

type Pair = { actor: Actor; subjectId: string }

/** Someone who looks at something from another feature, such as at a comment on their booking. */
function engineFor(config: Config, { db, identity, subjects }: SubjectContext, actor: Actor | null): Engine {
  let email: Promise<string | null> | undefined
  return {
    config,
    db,
    identity,
    subjects,
    emit: () => {
      throw new Error("Looking at something never sends a message.")
    },
    reportError: (error) => {
      throw error
    },
    now: new Date(),
    actor,
    request: null,
    trusted: false,
    isDelivery: false,
    verifiedEmail: async () => (email ??= readVerifiedEmail(identity, actor)),
    people: new Map()
  }
}

/** Asks once for each person, and the organization they're acting in, which of some things they can see. */
async function seenByEach(
  pairs: readonly Pair[],
  seen: (actor: Actor, ids: readonly string[]) => Promise<Set<string>>
): Promise<boolean[]> {
  const keyOf = ({ userId, orgId, roles }: Actor) => JSON.stringify([userId, orgId, roles])
  const groups = new Map<string, Pair[]>()
  for (const pair of pairs) {
    groups.set(keyOf(pair.actor), [...(groups.get(keyOf(pair.actor)) ?? []), pair])
  }
  const found = new Map(
    await Promise.all(
      Array.from(groups, async ([key, group]) => {
        const ids = unique(group.map(({ subjectId }) => subjectId))
        return [key, await seen(group[0]!.actor, ids)] as const
      })
    )
  )
  return pairs.map(({ actor, subjectId }) => found.get(keyOf(actor))?.has(subjectId) === true)
}

/** A kind of record, by what's read of it: which ones are there, and which of them someone sees. */
function defineRecords<Row extends { orgId: string }>({
  read,
  idOf,
  see
}: {
  read: (context: SubjectContext, ids: readonly string[]) => Promise<Row[]>
  idOf: (row: Row) => string | null
  see: (context: SubjectContext, actor: Actor | null, rows: readonly Row[]) => Promise<Set<string>>
}): Pick<SubjectDefinition, "canView" | "canViewMany" | "getOrgId" | "getOrgIds"> {
  const canViewMany = async (pairs: readonly Pair[], context: SubjectContext) => {
    const rows = await read(
      context,
      pairs.map(({ subjectId }) => subjectId)
    )
    return seenByEach(pairs, async (actor, ids) =>
      see(
        context,
        actor,
        rows.filter((row) => ids.includes(idOf(row) ?? ""))
      )
    )
  }
  const getOrgIds = async (refs: readonly { subjectId: string }[], context: SubjectContext) => {
    const rows = await read(
      context,
      refs.map(({ subjectId }) => subjectId)
    )
    return refs.map(({ subjectId }) => rows.find((row) => idOf(row) === subjectId)?.orgId || null)
  }
  return {
    canView: async (pair, context) => (await canViewMany([pair], context))[0] === true,
    canViewMany,
    getOrgId: async (ref, context) => (await getOrgIds([ref], context))[0] ?? null,
    getOrgIds
  }
}

/** Asks for each organization which of its rows someone sees. */
async function seenInEach<Row extends { orgId: string }>(
  rows: readonly Row[],
  idOf: (row: Row) => string | null,
  see: (ids: readonly string[], orgId: string) => Promise<Set<string>>
): Promise<Set<string>> {
  const found = await Promise.all(
    unique(rows.map(({ orgId }) => orgId)).map(async (orgId) =>
      see(
        rows
          .filter((row) => row.orgId === orgId)
          .map(idOf)
          .filter(isPresent),
        orgId
      )
    )
  )
  return new Set(found.flatMap((ids) => [...ids]))
}

/** Event types, events, series and bookings as subject types. Whoever can open one sees what's attached to it. */
export function schedulingSubjects(config: Config): Record<string, SubjectDefinition> {
  const readEventTypes = async ({ db }: SubjectContext, ids: readonly string[]) =>
    findIn<EventTypeRow>(db, eventTypeModel, "id", ids)
  const publicReadMany = async (refs: readonly { subjectId: string }[], context: SubjectContext) => {
    const rows = await readEventTypes(
      context,
      refs.map(({ subjectId }) => subjectId)
    )
    return refs.map(({ subjectId }) => rows.some(({ id, settings }) => id === subjectId && settings.isPublic))
  }
  const idOf = ({ id }: { id: string }) => id
  const bookingOf = ({ bookingId }: AttendeeRow) => bookingId
  return {
    [schedulingSubjectTypes.eventType]: {
      ...defineRecords<EventTypeRow>({
        read: readEventTypes,
        idOf,
        see: async (context, actor, rows) => seenEventTypes(engineFor(config, context, actor), rows)
      }),
      publicRead: async (ref, context) => (await publicReadMany([ref], context))[0] === true,
      publicReadMany
    },
    [schedulingSubjectTypes.event]: defineRecords<EventRow>({
      read: async ({ db }, ids) => findIn<EventRow>(db, eventModel, "id", ids),
      idOf,
      see: async (context, actor, rows) =>
        seenInEach(rows, idOf, async (ids, orgId) => seenEvents(engineFor(config, context, actor), ids, orgId))
    }),
    [schedulingSubjectTypes.series]: defineRecords<SeriesRow>({
      read: async ({ db }, ids) => findIn<SeriesRow>(db, seriesModel, "id", ids),
      idOf,
      see: async (context, actor, rows) =>
        seenInEach(rows, idOf, async (ids, orgId) => seenSeries(engineFor(config, context, actor), ids, orgId))
    }),
    [schedulingSubjectTypes.booking]: defineRecords<AttendeeRow>({
      read: async ({ db }, ids) => findIn<AttendeeRow>(db, attendeeModel, "bookingId", ids),
      idOf: bookingOf,
      see: async (context, actor, rows) =>
        seenInEach(rows, bookingOf, async (ids, orgId) => seenBookings(engineFor(config, context, actor), ids, orgId))
    })
  }
}
