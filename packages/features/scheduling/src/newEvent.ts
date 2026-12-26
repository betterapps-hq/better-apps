// The rows of something new: an event with its hosts, and a booking.
import { create, type Draft } from "./change.js"
import type { Engine } from "./engine.js"
import { setResources } from "./eventResources.js"
import { randomKey } from "./ids.js"
import { emptyCrowd, hostsIn, type Directory, type LoadedEvent, type LoadedSeries } from "./load.js"
import { addHost } from "./places.js"
import { bookingModel, eventModel, type BookingRow, type EventRow } from "./schema.js"

export type NewEvent = Pick<
  EventRow,
  "orgId" | "eventTypeId" | "title" | "description" | "startTime" | "endTime" | "timeZone" | "settings"
> &
  Partial<Pick<EventRow, "metadata" | "createdBy" | "changedAlone" | "seriesId" | "position" | "originalStartTime">>

export function eventRow({ now }: Engine, fields: NewEvent): EventRow {
  return {
    id: crypto.randomUUID(),
    seriesId: null,
    position: null,
    originalStartTime: null,
    status: "scheduled",
    metadata: null,
    createdBy: null,
    reason: null,
    endedBy: null,
    endedById: null,
    changedAlone: [],
    nextDueAt: null,
    lastNumber: 0,
    createdAt: now,
    updatedAt: now,
    ...fields
  }
}

/** Nobody is in it yet. */
export const emptyEvent = (
  { config }: Engine,
  event: EventRow,
  hosts: LoadedEvent["hosts"],
  { series = null, resourceIds = [] }: { series?: LoadedSeries | null; resourceIds?: readonly string[] } = {}
): LoadedEvent => ({
  event,
  series,
  hosts: hostsIn(hosts),
  resourceIds: [...resourceIds],
  crowd: emptyCrowd(config.limits.peoplePerEvent),
  maker: null,
  place: null,
  booking: null,
  ahead: 0,
  ranOut: null,
  hasEnded: false
})

/** Puts an event on the calendar. Each of its hosts takes a number, and what it uses has to be free. */
export function addEvent(
  draft: Draft,
  fields: NewEvent,
  {
    hostIds,
    resourceIds,
    series = null
  }: { hostIds: readonly string[]; resourceIds: readonly string[]; series?: LoadedSeries | null }
): LoadedEvent {
  const event = create(draft, eventModel, eventRow(draft.engine, fields))
  const hosts = hostIds.map((userId) => addHost(draft, event, userId))
  const loaded = emptyEvent(draft.engine, event, hosts, { series })
  setResources(draft, loaded, resourceIds)
  return loaded
}

/** Whoever a booking is for. */
export type Booker = Pick<BookingRow, "userId" | "name" | "email" | "timeZone">

/** What's known about someone with an account. */
export function toBooker({ users, schedules }: Directory, userId: string): Booker {
  const user = users.get(userId)
  return {
    userId,
    name: user?.name ?? null,
    email: user?.email?.toLowerCase() ?? null,
    timeZone: schedules.get(userId)?.timeZone ?? null
  }
}

type NewBooking = Booker &
  Partial<Pick<BookingRow, "isInvited" | "additionalFields" | "idempotencyKey" | "seriesId" | "status">>

export function addBooking(draft: Draft, fields: NewBooking): BookingRow {
  const { now } = draft.engine
  return create<BookingRow>(draft, bookingModel, {
    id: crypto.randomUUID(),
    key: randomKey(),
    idempotencyKey: null,
    isInvited: false,
    additionalFields: null,
    seriesId: null,
    status: null,
    waitNumber: null,
    requestId: null,
    answerBy: null,
    reason: null,
    endedBy: null,
    endedById: null,
    lastNumber: 0,
    createdAt: now,
    updatedAt: now,
    ...fields
  })
}
