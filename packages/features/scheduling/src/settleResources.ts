// Makes sure that nothing is used twice at once, such as a room: the one place that looks at it, for every change.
import { eventsShownIn } from "./access.js"
import { logResource, rowsIn, type Draft, type UsesResources } from "./change.js"
import { isPresent, unique } from "./engine.js"
import { SchedulingError } from "./errors.js"
import { setResources } from "./eventResources.js"
import { startsFor } from "./filters.js"
import { notOpen, refuse } from "./notice.js"
import type { Overlap } from "./records.js"
import { endUnanswered } from "./requests.js"
import {
  inTheWayOf,
  issuesOf,
  readResources,
  requireResources,
  timeOf,
  toBusyTimes,
  usedBy,
  type InTheWay,
  type ResourceUse
} from "./resourceDays.js"
import { eventModel, type EventRow } from "./schema.js"

/** What becomes of an event when something it wants is taken or closed. */
type WhenTaken =
  /** Nothing is saved. */
  | "refuse"
  /** It uses it anyway, since a host or manager says so. */
  | "allow"
  /** It goes without, since nobody can be asked. */
  | "leaveOut"

/** A resource that an event had to go without. */
export type MissingResource = { eventId: string; resourceId: string }

type Hit = InTheWay & { event: EventRow }

/** Refuses a time at which some resources aren't free, and says which they are. */
export function refuseTaken(
  draft: Pick<Draft, "by">,
  dates: readonly { date: string; inTheWay: readonly InTheWay[] }[]
): never {
  const issues = dates.flatMap(({ date, inTheWay }) => issuesOf(date, inTheWay, draft))
  const [first] = issues
  if (!first) {
    return refuse(notOpen)
  }
  const message =
    issues.length === 1
      ? first.message
      : "Some of these resources are taken or closed at that time. Pick others, or another time."
  throw new SchedulingError("TAKEN", message, { issues })
}

const toOverlaps = ({ event, ...inTheWay }: Hit): Overlap[] =>
  toBusyTimes(inTheWay).map(({ startTime, endTime, eventId, title }) => ({
    userId: null,
    resourceId: inTheWay.resourceId,
    startTime,
    endTime,
    eventId,
    title,
    forEventId: event.id
  }))

/** An event with the resources that have to be free for it. */
type Wanted = { loaded: UsesResources; resourceIds: string[] }

/** Takes out what a change has to look at, the soonest event first. */
function takeWanted({ taking }: Draft): Wanted[] {
  const wanted = [...taking.values()].map(({ loaded, resourceIds }) => ({
    loaded,
    resourceIds: loaded.event.status === "scheduled" ? loaded.resourceIds.filter((id) => resourceIds.has(id)) : []
  }))
  taking.forEach(({ resourceIds }) => resourceIds.clear())
  return wanted
    .filter(({ resourceIds }) => resourceIds.length > 0)
    .sort((a, b) => a.loaded.event.startTime.getTime() - b.loaded.event.startTime.getTime())
}

/**
 * What each resource is used for once this change is saved, apart from the events that want it now. A request that nobody
 * answered in time and that's in the way of one of those ends with this change.
 */
async function readKept(draft: Draft, wanted: readonly Wanted[]): Promise<Map<string, ResourceUse[]>> {
  const { engine, taking, resources: known } = draft
  const ids = unique(wanted.flatMap(({ resourceIds }) => resourceIds))
  const events = wanted.map(({ loaded }) => loaded.event)
  const orgId = events[0]?.orgId ?? ""
  const time = {
    start: Math.min(...events.map(({ startTime }) => startTime.getTime())),
    end: Math.max(...events.map(({ endTime }) => endTime.getTime()))
  }
  // The numbers come first, so whatever changes after this is missed by nobody.
  await requireResources(engine, ids, orgId, { known })
  const days = await readResources(engine, ids, { orgIds: [orgId], time, known })

  const isCancelled = new Set(
    rowsIn<EventRow>(draft, eventModel)
      .filter(({ status }) => status === "cancelled")
      .map(({ id }) => id)
  )
  const wants = new Map(wanted.map(({ loaded, resourceIds }) => [loaded.event.id, resourceIds]))
  const others = Array.from(taking.values(), ({ loaded }) => loaded).filter(({ event }) => event.status === "scheduled")
  const kept = new Map(
    ids.map((id) => [
      id,
      [
        ...days.get(id)!.uses.filter(({ eventId }) => !taking.has(eventId) && !isCancelled.has(eventId)),
        ...others
          .filter(({ event, resourceIds }) => resourceIds.includes(id) && !wants.get(event.id)?.includes(id))
          .map(({ event }) => usedBy(event))
      ]
    ])
  )
  const late = wanted.flatMap(({ loaded, resourceIds }) =>
    resourceIds.flatMap((id) =>
      kept
        .get(id)!
        .filter(
          (use) =>
            use.hasRunOut && use.start < loaded.event.endTime.getTime() && use.end > loaded.event.startTime.getTime()
        )
    )
  )
  if (late.length > 0) {
    const stillOn = await endUnanswered(draft, unique(late.map(({ eventId }) => eventId)))
    for (const [id, uses] of kept) {
      kept.set(
        id,
        uses.map((use) => {
          const event = stillOn.find((one) => one.id === use.eventId)
          return event ? usedBy(event) : use
        })
      )
    }
  }
  return kept
}

/**
 * Looks at every resource that this change gives to an event, or that an event takes to another time. It has to be open,
 * and nothing else can have it, which goes for two dates of this change too. This change takes the next number of each,
 * so when two people want a room at one moment, one of them has to look again.
 *
 * `makeChange` does this for every change, and refuses what isn't free. A change that may go over something does it
 * before that, and gets what was in the way.
 */
export async function settleResources(
  draft: Draft,
  whenTaken: WhenTaken = "refuse"
): Promise<{ overlaps: Overlap[]; missing: MissingResource[] }> {
  const wanted = takeWanted(draft)
  if (wanted.length === 0) {
    return { overlaps: [], missing: [] }
  }
  const { rows, days } = draft.resources
  const kept = await readKept(draft, wanted)
  const hits: Hit[] = []
  for (const { loaded, resourceIds } of wanted) {
    const { event } = loaded
    const own: Hit[] = []
    for (const id of resourceIds) {
      const uses = kept.get(id)!
      const inTheWay = inTheWayOf({ ...days.get(id)!, uses }, timeOf(event))
      if (inTheWay) {
        own.push({ ...inTheWay, event })
      }
      if (!inTheWay || whenTaken !== "leaveOut") {
        uses.push(usedBy(event))
      }
      if (!draft.counted.has(id)) {
        logResource(
          draft,
          rows.get(id)!,
          event.seriesId === null ? { eventId: event.id } : { seriesId: event.seriesId }
        )
      }
    }
    hits.push(...own)
    if (whenTaken === "leaveOut" && own.length > 0) {
      const taken = own.map(({ resourceId }) => resourceId)
      setResources(
        draft,
        loaded,
        loaded.resourceIds.filter((id) => !taken.includes(id))
      )
    }
  }
  if (whenTaken === "refuse" && hits.length > 0) {
    const isNew = (event: EventRow) => draft.created.get(eventModel)?.has(event) === true
    refuseTaken(
      draft,
      hits.map(({ event, ...inTheWay }) => ({
        date: isNew(event) ? event.startTime.toISOString() : event.id,
        inTheWay: [inTheWay]
      }))
    )
  }
  return whenTaken === "leaveOut"
    ? { overlaps: [], missing: hits.map(({ event, resourceId }) => ({ eventId: event.id, resourceId })) }
    : { overlaps: hits.flatMap(toOverlaps), missing: [] }
}

/**
 * Leaves out which event has a resource when the caller can't be told, as `listBusyTimes` does. They still hear that
 * it's taken, and when.
 */
async function hideUnseen({ engine, taking }: Draft, overlaps: Overlap[]): Promise<Overlap[]> {
  // Whoever makes the change knows the events it's about.
  const others = overlaps.filter(({ eventId }) => eventId !== null && !taking.has(eventId))
  const [first] = others
  if (engine.trusted || !first) {
    return overlaps
  }
  const shown = await eventsShownIn(engine, unique(others.map(({ resourceId }) => resourceId).filter(isPresent)), {
    ids: unique(others.map(({ eventId }) => eventId).filter(isPresent)),
    orgId: taking.get(first.forEventId)?.loaded.event.orgId ?? "",
    starts: startsFor({
      start: Math.min(...others.map(({ startTime }) => startTime.getTime())),
      end: Math.max(...others.map(({ endTime }) => endTime.getTime()))
    })
  })
  return overlaps.map((overlap) =>
    others.includes(overlap) && !shown.has(overlap.eventId ?? "") ? { ...overlap, eventId: null, title: null } : overlap
  )
}

/** Does that for a call that can say `allowConflicts`. Returns what's in the way then. */
export async function overlapsOfResources(draft: Draft, allowConflicts = false): Promise<Overlap[]> {
  const { overlaps } = await settleResources(draft, allowConflicts ? "allow" : "refuse")
  return hideUnseen(draft, overlaps)
}
