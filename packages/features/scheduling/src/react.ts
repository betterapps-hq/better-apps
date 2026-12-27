// React hooks over the scheduling store, with no UI: apps bring their own calendars, buttons and lists.
import { useBetterApps, useStore } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import { BetterAppsClientError } from "better-apps/client"
import { useCallback, useEffect, useMemo, useState } from "react"
import type { EventTypeTimesInput, PeopleTimesInput } from "./callInputs.js"
import {
  createSchedulingClient,
  groupByDay,
  readKey,
  type InputOf,
  type OutputOf,
  type PagedName,
  type Read,
  type ReadInput,
  type ReadName,
  type SchedulingClient,
  type ShownViewer,
  type SlotDay,
  type WriteName
} from "./client.js"
import { defaultLimits } from "./limits.js"

/** Where a read stands. */
export type ReadResult = {
  /**
   * `ready` once there's something to show, also while it loads again. `idle` when the hook was given `null`. After an
   * `error`, what was there stays, unless they can't see it any more.
   */
  state: "idle" | "loading" | "ready" | "error"
  /** Why it last failed. */
  error: Error | null
  /** Whether something newer is loading behind what's on screen, such as another month. */
  isRefreshing: boolean
  /** Loads it again. A failure is in `error`. */
  refresh(): Promise<void>
}

/** A list that comes a page at a time. */
export type PagedResult = ReadResult & {
  hasMore: boolean
  /** Adds the next page. A failure is in `error`. */
  loadMore(): Promise<void>
}

/** Where the hook's own changes stand. Each one returns what changed, or `null` when it was refused. */
export type WriteResult = {
  /** Why the latest was refused, until the next one. */
  writeError: Error | null
  /** Whether a change is on its way. In a list, an id says it for one of them. */
  isPending(id?: string): boolean
}

type Written<App, Name extends WriteName> = Promise<OutputOf<App, Name> | null>
type Row<App, Name extends ReadName, Rows extends string> =
  OutputOf<App, Name> extends { [Each in Rows]: (infer One)[] } ? One : never
type Field<App, Name extends ReadName, Key extends string> =
  OutputOf<App, Name> extends { [Each in Key]: infer Value } ? Value : never

/** Something from a list, or only its `id`. */
type Listed = { id: string }

/** Someone in a list, by what they booked. Only hosts and managers see that. */
type OfBooking = { bookingId: string | null }

/** A booking that's shown. Its `requestId` says which request the answer is about. */
type Requested = Listed & { requestId: string | null }

type Ids = string | readonly string[]

type Showing = {
  /** Whose dates `days` has. The browser's, unless it's given. */
  timeZone?: string | undefined
  /** Loads the times again when someone comes back to the page. */
  refreshOnFocus?: boolean | undefined
}

export type AvailabilityInput<EventTypeId extends Ids = Ids> = Omit<EventTypeTimesInput, "eventTypeId"> &
  Showing & {
    /** One event type, or a list of them, such as a lesson at each of two locations. */
    eventTypeId: EventTypeId
  }

/** Whose free time to show, and of which rooms or other resources, such as to find a time for a meeting. */
export type PeopleAvailabilityInput = PeopleTimesInput & Showing

type SlotOf<App> = Row<App, "getAvailability", "slots">
type Times<Slot> = {
  /** The soonest first. */
  slots: Slot[]
  /** Every date from `from` to `to`, each with its slots. */
  days: SlotDay<Slot>[]
}

/** What's booked. With a list of event types, it says which one, as the slot that was picked does. */
export type BookSlotInput<App, EventTypeId extends Ids = Ids> = Omit<
  Extract<InputOf<App, "book">, { eventTypeId: string }>,
  "eventTypeId" | "eventId" | "hostId" | "resourceIds" | "attendeeIds" | "idempotencyKey"
> &
  (EventTypeId extends string ? { eventTypeId?: string | undefined } : { eventTypeId: string })

/** What someone gives to sign up for the event that's shown. */
export type BookEventInput<App> = Omit<
  Extract<InputOf<App, "book">, { eventId: string }>,
  "eventId" | "eventTypeId" | "startTime" | "hostId" | "resourceIds" | "attendeeIds" | "idempotencyKey"
>

/** What someone gives to sign up for every date that's left of the series that's shown. */
export type BookSeriesInput<App> = Omit<
  Extract<InputOf<App, "book">, { seriesId: string }>,
  "seriesId" | "eventId" | "eventTypeId" | "startTime" | "hostId" | "resourceIds" | "attendeeIds" | "idempotencyKey"
>

/** An event whose people to show. Someone who's in it without an account needs their booking's `key`. */
export type AttendeesTarget = { eventId: string; seriesId?: undefined; key?: string | undefined }

/** A series that's booked as a whole, whose people to show. */
export type SeriesAttendeesTarget = { seriesId: string; eventId?: undefined; key?: undefined }

/** Which of a series' people to show. */
export type SeriesAttendeesFilter<App = BetterApp> = Omit<ReadInput<App, "listSeriesAttendees">, "seriesId">

/** Which of an event's people to show. */
export type AttendeesFilter<App = BetterApp> = Omit<ReadInput<App, "listAttendees">, "eventId" | "key">

/** A booking to open. Someone without an account needs its `key`. */
export type BookingTarget = { bookingId: string; key?: string | undefined }

type OneDate = {
  /** Which of the booking's dates it's about. */
  eventId?: string | undefined
}

export type SchedulingHooks<App = BetterApp> = {
  /** The times that are open to book. */
  useAvailability<const EventTypeId extends Ids>(
    input: AvailabilityInput<EventTypeId> | null
  ): ReadResult &
    WriteResult &
    Times<SlotOf<App> & { eventTypeId: string }> & {
      /** Books one of the slots. A double click, or another try after the connection dropped, books it once. */
      book(input: BookSlotInput<App, EventTypeId>): Written<App, "book">
    }
  /** When some people are all free. There's nothing to book. */
  useAvailability(input: PeopleAvailabilityInput | null): ReadResult & Times<SlotOf<App>>
  /** One booking, with its dates and what the caller can do. */
  useBooking(target: BookingTarget | null): ReadResult &
    WriteResult & {
      booking: Field<App, "getBooking", "booking"> | null
      /** The booking's dates, the soonest first. */
      events: Field<App, "getBooking", "events">
      viewer: ShownViewer
      reschedule(
        input: Omit<InputOf<App, "rescheduleBooking">, "bookingId" | "key" | "eventId"> & OneDate
      ): Written<App, "rescheduleBooking">
      /** Asks whoever booked to move. For hosts and managers. */
      requestReschedule(
        input: Omit<InputOf<App, "requestReschedule">, "bookingId" | "eventId"> & OneDate
      ): Written<App, "requestReschedule">
      /** Changes what they typed. After another `email`, the answer has the booking's new `key`. */
      update(input: Omit<InputOf<App, "updateBooking">, "bookingId" | "key">): Written<App, "updateBooking">
      /** Cancels the booking, or one date of it. */
      cancel(input?: { reason?: string | undefined } & OneDate): Written<App, "cancelBooking">
      /**
       * Answers an invitation, a place that's held for them, or a host who asked for another time. An `eventId` makes
       * it about that date alone.
       */
      answer(
        input: Omit<InputOf<App, "answerInvitation">, "bookingId" | "key"> & OneDate
      ): Written<App, "answerInvitation">
      /** Says yes to the request that's shown. For hosts and managers. */
      confirm(): Written<App, "answerRequest">
      /** Says no to it. */
      decline(input?: { reason?: string | undefined }): Written<App, "answerRequest">
      /** Gives them the place they're waiting for, also when it's full. For hosts and managers. */
      promote(input?: OneDate): Written<App, "promoteBooking">
    }
  /** The bookings that the caller hosts, made or can see. */
  useBookings(filter?: ReadInput<App, "listBookings"> | null): PagedResult &
    WriteResult & {
      bookings: Field<App, "listBookings", "bookings">
      /** Says yes to the request that a booking is shown with. For hosts and managers. */
      confirm(booking: Requested): Written<App, "answerRequest">
      /** Says no to it. */
      decline(booking: Requested, input?: { reason?: string | undefined }): Written<App, "answerRequest">
      cancel(booking: Listed, input?: { reason?: string | undefined }): Written<App, "cancelBooking">
    }
  /** One event, with what the caller can do. */
  useEvent(eventId: string | null): ReadResult &
    WriteResult & {
      event: Field<App, "getEvent", "event"> | null
      viewer: ShownViewer
      /**
       * Signs up for it at the time that's shown, or for its waitlist when it's full and `waitlist` is true. A double
       * click, or another try, signs up once.
       */
      book(input?: BookEventInput<App>): Written<App, "book">
      /** Invites a list of any length, in groups that fit. For hosts and managers. */
      invite(input: Omit<InputOf<App, "invite">, "eventId">): Written<App, "invite">
      update(input: Omit<InputOf<App, "updateEvent">, "eventId">): Written<App, "updateEvent">
      cancel(input?: { reason?: string | undefined }): Written<App, "cancelEvent">
    }
  /** The events that the caller hosts, attends or can see. With `from` and `to`, it has everything in that time. */
  useEvents(filter?: ReadInput<App, "listEvents"> | null): PagedResult &
    WriteResult & {
      events: Field<App, "listEvents", "events">
      /** Whether the caller can make one that they host. */
      canCreate: boolean
      create(input: InputOf<App, "createEvent">): Written<App, "createEvent">
      update(event: Listed, input: Omit<InputOf<App, "updateEvent">, "eventId">): Written<App, "updateEvent">
      cancel(event: Listed, input?: { reason?: string | undefined }): Written<App, "cancelEvent">
    }
  /** Something that repeats, with what the caller can do. Its dates are in `useEvents({ seriesId })`. */
  useSeries(seriesId: string | null): ReadResult &
    WriteResult & {
      series: Field<App, "getSeries", "series"> | null
      viewer: ShownViewer
      /**
       * Signs up for every date that's left, or waits for a place where it's full and `waitlist` is true. A double
       * click, or another try, signs up once.
       */
      book(input?: BookSeriesInput<App>): Written<App, "book">
      /** Invites a list of any length, in groups that fit, for every date that's ahead. For hosts and managers. */
      invite(input: Omit<InputOf<App, "inviteToSeries">, "seriesId">): Written<App, "inviteToSeries">
      /** Gives everyone in a list of any length a place at once, while there are seats. For hosts and managers. */
      addAttendees(input: Omit<InputOf<App, "addSeriesAttendees">, "seriesId">): Written<App, "addSeriesAttendees">
      /** Changes every date that's ahead, or those from a `fromEventId` on. */
      update(input: Omit<InputOf<App, "updateSeries">, "seriesId">): Written<App, "updateSeries">
      /** Cancels every date that's ahead, or those from a `fromEventId` on. */
      cancel(input?: Omit<InputOf<App, "cancelSeries">, "seriesId">): Written<App, "cancelSeries">
    }
  /** What repeats, of what the caller hosts, attends or can see. A series is in it once, and not each of its dates. */
  useSeriesList(filter?: ReadInput<App, "listSeries"> | null): PagedResult &
    WriteResult & {
      series: Field<App, "listSeries", "series">
      update(series: Listed, input: Omit<InputOf<App, "updateSeries">, "seriesId">): Written<App, "updateSeries">
      cancel(series: Listed, input?: Omit<InputOf<App, "cancelSeries">, "seriesId">): Written<App, "cancelSeries">
    }
  /** Who's in an event. With `showAttendees`, its people see each other's names, and hosts and managers see it all. */
  useAttendees(
    target: AttendeesTarget | null,
    filter?: AttendeesFilter<App>
  ): PagedResult &
    WriteResult & {
      attendees: Field<App, "listAttendees", "attendees">
      /** How many have each status, gave each answer, and came. `null` for whoever isn't a host or manager. */
      counts: Field<App, "listAttendees", "counts">
      /** Says whether some of them came. `null` takes that back. For hosts and managers. */
      mark(attendees: OfBooking | readonly OfBooking[], attended: boolean | null): Written<App, "markAttendance">
      /** Gives someone the place they're waiting for, also when it's full. For hosts and managers. */
      promote(attendee: OfBooking): Written<App, "promoteBookingEvent">
    }
  /** Who's in a series that's booked as a whole, for its hosts and managers. */
  useAttendees(
    target: SeriesAttendeesTarget,
    filter?: SeriesAttendeesFilter<App>
  ): PagedResult &
    WriteResult & {
      attendees: Field<App, "listSeriesAttendees", "attendees">
      /** How many have each status, and gave each answer for its next date. */
      counts: Field<App, "listSeriesAttendees", "counts">
      /** Gives someone the place in the series that they're waiting for, also when it's full. */
      promote(attendee: OfBooking): Written<App, "promoteBooking">
    }
  /** Something people can book, such as "Intro call". */
  useEventType(eventTypeId: string | null): ReadResult &
    WriteResult & {
      eventType: Field<App, "getEventType", "eventType"> | null
      viewer: ShownViewer
      update(input: Omit<InputOf<App, "updateEventType">, "eventTypeId">): Written<App, "updateEventType">
    }
  useEventTypes(filter?: ReadInput<App, "listEventTypes"> | null): PagedResult &
    WriteResult & {
      eventTypes: Field<App, "listEventTypes", "eventTypes">
      /** Whether the caller can make one that they host. */
      canCreate: boolean
      create(input: InputOf<App, "createEventType">): Written<App, "createEventType">
      update(
        eventType: Listed,
        input: Omit<InputOf<App, "updateEventType">, "eventTypeId">
      ): Written<App, "updateEventType">
    }
  /**
   * When some rooms or other resources are taken or closed, and by what, all of the time that's asked about. For the
   * members of their organization.
   */
  useBusyTimes(
    input: ReadInput<App, "listBusyTimes"> | null
  ): ReadResult & { busyTimes: Field<App, "listBusyTimes", "busyTimes"> }
  /** Someone's schedules, or the caller's own. */
  useSchedules(userId?: string | null): ReadResult &
    WriteResult & {
      schedules: Field<App, "listSchedules", "schedules">
      canManage: boolean
      create(
        input: Omit<Exclude<InputOf<App, "createSchedule">, { userId: null }>, "userId" | "orgId">
      ): Written<App, "createSchedule">
      update(
        schedule: Listed,
        input: Omit<InputOf<App, "updateSchedule">, "scheduleId">
      ): Written<App, "updateSchedule">
      /** Returns the id of the one that's gone. */
      remove(schedule: Listed): Promise<{ scheduleId: string } | null>
    }
  useSchedule(scheduleId: string | null): ReadResult &
    WriteResult & {
      schedule: Field<App, "getSchedule", "schedule"> | null
      canManage: boolean
      update(input: Omit<InputOf<App, "updateSchedule">, "scheduleId">): Written<App, "updateSchedule">
      /** Returns the id of the one that's gone. */
      remove(): Promise<{ scheduleId: string } | null>
    }
}

const useSchedulingClient = (): SchedulingClient => createSchedulingClient(useBetterApps())

const nobody: ShownViewer = {
  bookingId: null,
  role: null,
  isHost: false,
  canBook: false,
  cannotBookReason: null,
  canJoinWaitlist: false,
  canManage: false,
  canReschedule: false,
  canCancel: false,
  canDecide: false,
  mustAnswer: false
}
const none: never[] = []

/** The most people in one call, when a hook gets a longer list. */
const peopleAtOnce = defaultLimits.peoplePerCall

const browserTimeZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone

type Kept = { about: string; person: number; key: string; data: unknown }

/**
 * Keeps a read current while it's on screen. When it's asked for another time, such as the next month, or for other
 * words, the last answer stays until the next one is there.
 */
function useRead<Name extends ReadName>(name: Name, input: ReadInput<BetterApp, Name> | null) {
  const scheduling = useSchedulingClient()
  const key = input === null ? null : readKey(name, input)
  const read = useStore(scheduling.store, ({ reads }) => (key === null ? undefined : reads[key])) as
    | Read<OutputOf<BetterApp, Name>>
    | undefined
  const person = useStore(scheduling.store, (state) => state.person)
  const { from: _from, to: _to, search: _search, ...rest } = (input ?? {}) as Record<string, unknown>
  const about = readKey(name, rest)
  const [last, setLast] = useState<Kept | null>(null)
  if (key !== null && read?.data && (last?.data !== read.data || last.key !== key)) {
    setLast({ about, person, key, data: read.data })
  }
  useEffect(() => {
    if (key === null) {
      return undefined
    }
    const [, given] = JSON.parse(key) as [Name, ReadInput<BetterApp, Name>]
    return scheduling.show(name, given)
  }, [scheduling, name, key])
  const refresh = useCallback(async () => {
    if (key !== null) {
      await scheduling.load(name, (JSON.parse(key) as [Name, ReadInput<BetterApp, Name>])[1])
    }
  }, [scheduling, name, key])

  // After a refusal there's nothing left that they can see.
  const canKeep =
    last?.about === about && last.person === person && !(read?.error && !read.data && isRefused(read.error))
  const kept = canKeep ? last : null
  const held = read?.data ? { key, data: read.data } : kept
  const isLoading = key !== null && (!read || read.isLoading || read.isStale)
  return {
    scheduling,
    key,
    /** Changes when a hook is about something else, or someone else. */
    about: `${person}${about}`,
    data: key === null ? null : ((held?.data ?? null) as OutputOf<BetterApp, Name> | null),
    /** What was asked for the answer that's shown. */
    shownInput: key !== null && held?.key ? (JSON.parse(held.key) as [Name, ReadInput<BetterApp, Name>])[1] : null,
    result: {
      state: stateOf(key, read, held !== null),
      error: read?.error ?? null,
      isRefreshing: isLoading && held !== null,
      refresh
    }
  }
}

function stateOf(key: string | null, read: Read | undefined, hasSomething: boolean): ReadResult["state"] {
  if (key === null) {
    return "idle"
  }
  if (read?.state === "error") {
    return "error"
  }
  return hasSomething ? "ready" : "loading"
}

const isRefused = (error: Error) =>
  error instanceof BetterAppsClientError && ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"].includes(error.code)

function usePages<Name extends PagedName>(name: Name, input: ReadInput<BetterApp, Name> | null) {
  const { scheduling, key, result, ...rest } = useRead(name, input)
  const loadMore = useCallback(async () => {
    if (key !== null) {
      await scheduling.loadMore(name, (JSON.parse(key) as [Name, ReadInput<BetterApp, Name>])[1])
    }
  }, [scheduling, name, key])
  const { cursor = null } = (rest.data ?? {}) as { cursor?: string | null }
  return { scheduling, key, ...rest, result: { ...result, hasMore: cursor !== null, loadMore } }
}

const isAborted = (error: unknown) => error instanceof BetterAppsClientError && error.code === "ABORTED"

type AnyInput = Record<string, unknown>

/** Whether a call was refused for how long one of its lists is, and not for something in it. */
const isTooLong = (error: unknown, field: string) =>
  error instanceof BetterAppsClientError &&
  error.code === "INVALID_INPUT" &&
  (error.issues ?? []).some(({ path }) => path?.length === 1 && path[0] === field)

/** The refusal of a group, with its `issues` about the place that each item has in the whole list. */
function inWholeList(error: unknown, field: string, sent: number): unknown {
  if (sent === 0 || !(error instanceof BetterAppsClientError) || !error.issues) {
    return error
  }
  const { code, message, status, cause } = error
  const issues = error.issues.map((issue) => {
    const [name, index, ...rest] = issue.path ?? []
    return name === field && typeof index === "number" ? { ...issue, path: [name, index + sent, ...rest] } : issue
  })
  return new BetterAppsClientError(code, message, { status, issues, cause })
}

/**
 * Sends a long list in groups, one after the other, so those before a group that fails are in. How many fit goes by the
 * app's limits and by how many dates a series has, so a group that's too long is halved.
 */
async function sendGroups<Item, Answer>(
  items: readonly Item[],
  field: string,
  send: (group: Item[]) => Promise<Answer>
): Promise<Answer[]> {
  const answers: Answer[] = []
  let size = peopleAtOnce
  for (let sent = 0; sent < items.length;) {
    const group = items.slice(sent, sent + size)
    try {
      answers.push(await send(group))
      sent += group.length
    } catch (error) {
      if (group.length === 1 || !isTooLong(error, field)) {
        throw inWholeList(error, field, sent)
      }
      size = Math.ceil(group.length / 2)
    }
  }
  return answers
}

/** Makes changes, and remembers why the latest was refused for as long as the hook is about the same thing. */
function useWrites(scheduling: SchedulingClient, about: string, ids: readonly string[]) {
  const [refused, setRefused] = useState<{ about: string; error: Error } | null>(null)
  const pending = useStore(scheduling.store, (state) => state.pending)
  const refuse = useCallback(
    (error: unknown) => {
      // A call that a reset cancelled was someone else's.
      if (!isAborted(error)) {
        setRefused({ about, error: error instanceof Error ? error : new Error(String(error)) })
      }
      return null
    },
    [about]
  )
  const write = useCallback(
    async <Name extends WriteName>(name: Name, input: unknown): Written<BetterApp, Name> => {
      setRefused(null)
      return scheduling.write(name, input as InputOf<BetterApp, Name>).catch(refuse)
    },
    [scheduling, refuse]
  )
  /** Sends a list of any length, in one field of the input. Returns the answer to each group. */
  const writeGroups = useCallback(
    async <Name extends WriteName>(
      name: Name,
      field: string,
      items: readonly unknown[],
      input: AnyInput
    ): Promise<OutputOf<BetterApp, Name>[] | null> => {
      setRefused(null)
      const send = async (group: unknown[]) =>
        scheduling.write(name, { ...input, [field]: group } as unknown as InputOf<BetterApp, Name>)
      return sendGroups(items, field, send).catch(refuse)
    },
    [scheduling, refuse]
  )
  const joined = ids.join("\n")
  const isPending = useCallback(
    (id?: string) =>
      id === undefined ? joined.split("\n").some((own) => pending.includes(own)) : pending.includes(id),
    [pending, joined]
  )
  return {
    write,
    writeGroups,
    refuse,
    writes: { writeError: refused?.about === about ? refused.error : null, isPending }
  }
}

/** Answers the request that's on screen, so nobody says yes to a time they haven't seen. */
function useDecide({ write, refuse }: Pick<ReturnType<typeof useWrites>, "write" | "refuse">) {
  return useCallback(
    async (
      { id, requestId }: Requested,
      answer: { status: "confirmed" | "declined"; reason?: string | undefined }
    ): Written<BetterApp, "answerRequest"> =>
      requestId === null
        ? refuse(new BetterAppsClientError("CONFLICT", "This isn't waiting for an answer any more.", { status: 0 }))
        : write("answerRequest", { bookingId: id, requestId, ...answer }),
    [write, refuse]
  )
}

function useAvailability(input: AvailabilityInput | PeopleAvailabilityInput | null) {
  const { timeZone, refreshOnFocus = false, ...asked } = input ?? ({} as Partial<AvailabilityInput>)
  const { scheduling, about, data, shownInput, result } = useRead(
    "getAvailability",
    input && (asked as ReadInput<BetterApp, "getAvailability">)
  )
  const { eventTypeId = none, hostId, resourceIds, attendeeIds } = asked
  const eventTypeIds = typeof eventTypeId === "string" ? [eventTypeId] : eventTypeId
  const [only, another] = eventTypeIds
  const { write, writes } = useWrites(scheduling, about, eventTypeIds)

  const { refresh } = result
  useEffect(() => {
    if (!refreshOnFocus) {
      return undefined
    }
    const onReturn = () => {
      if (document.visibilityState === "visible") {
        void refresh()
      }
    }
    document.addEventListener("visibilitychange", onReturn)
    return () => document.removeEventListener("visibilitychange", onReturn)
  }, [refreshOnFocus, refresh])

  const slots = data?.slots ?? none
  const { from, to } = shownInput ?? {}
  const days = useMemo(
    () => (data && from && to ? groupByDay(slots, { from, to, timeZone: timeZone ?? browserTimeZone() }) : none),
    [data, slots, from, to, timeZone]
  )
  const own = another === undefined ? only : undefined
  const book = useCallback(
    async (booked: AnyInput) =>
      write("book", {
        eventTypeId: own,
        ...(hostId === undefined ? {} : { hostId }),
        ...(resourceIds === undefined ? {} : { resourceIds }),
        ...(attendeeIds === undefined ? {} : { attendeeIds }),
        // Someone else's time zone isn't this browser's.
        ...(booked.person ? {} : { timeZone: timeZone ?? browserTimeZone() }),
        ...booked
      }),
    [write, own, hostId, resourceIds, attendeeIds, timeZone]
  )
  return { slots, days, ...result, book, ...writes }
}

type BookingEvents = NonNullable<Field<BetterApp, "getBooking", "events">>

function useBooking(target: BookingTarget | null) {
  const { bookingId = "", key } = target ?? {}
  const ref = useMemo(() => ({ bookingId, ...(key === undefined ? {} : { key }) }), [bookingId, key])
  const { scheduling, about, data, result } = useRead("getBooking", target && ref)
  const { write, refuse, writes } = useWrites(scheduling, about, [bookingId])
  const events: BookingEvents = data?.events ?? none
  const [only, another] = events
  const onlyId = another === undefined ? only?.id : undefined
  const decide = useDecide({ write, refuse })
  const { requestId = null, isInvited = false } = data?.booking ?? {}
  // What they were asked is about every date at once, unless they say which.
  const isAsked = isInvited || events.some(({ status }) => status === "offered")
  const calls = useMemo(() => {
    /** Makes a change to one of the dates: the one that's named, or the only one. */
    const change = async (
      name: "rescheduleBooking" | "requestReschedule" | "answerBookingEvent",
      { eventId = onlyId, ...input }: OneDate & AnyInput
    ) => {
      if (eventId === undefined) {
        const message = "Say which date it's about, with its `eventId`."
        return refuse(new BetterAppsClientError("INVALID_INPUT", message, { status: 0 }))
      }
      return write(name, { ...(name === "requestReschedule" ? { bookingId } : ref), eventId, ...input })
    }
    return {
      reschedule: async (input: OneDate & AnyInput) => change("rescheduleBooking", input),
      requestReschedule: async (input: OneDate & AnyInput) => change("requestReschedule", input),
      answer: async ({ eventId, ...input }: OneDate & AnyInput) => {
        const said = { timeZone: browserTimeZone(), ...input }
        return isAsked && eventId === undefined
          ? write("answerInvitation", { ...ref, ...said })
          : change("answerBookingEvent", { eventId, ...said })
      },
      update: async (input: AnyInput) => write("updateBooking", { ...ref, ...input }),
      cancel: async ({ eventId, ...input }: OneDate & AnyInput = {}) =>
        eventId === undefined
          ? write("cancelBooking", { ...ref, ...input })
          : write("cancelBookingEvent", { ...ref, eventId, ...input }),
      confirm: async () => decide({ id: bookingId, requestId }, { status: "confirmed" }),
      decline: async (input: { reason?: string | undefined } = {}) =>
        decide({ id: bookingId, requestId }, { status: "declined", ...input }),
      promote: async ({ eventId }: OneDate = {}) =>
        eventId === undefined
          ? write("promoteBooking", { bookingId })
          : write("promoteBookingEvent", { bookingId, eventId })
    }
  }, [write, refuse, decide, ref, bookingId, requestId, isAsked, onlyId])
  return { booking: data?.booking ?? null, events, viewer: data?.viewer ?? nobody, ...result, ...calls, ...writes }
}

function useBookings(filter: ReadInput<BetterApp, "listBookings"> | null = {}) {
  const { scheduling, about, data, result } = usePages("listBookings", filter)
  const bookings = data?.bookings ?? none
  const { write, refuse, writes } = useWrites(
    scheduling,
    about,
    bookings.map(({ booking }) => booking.id)
  )
  const decide = useDecide({ write, refuse })
  const calls = useMemo(
    () => ({
      cancel: async ({ id }: Listed, input: AnyInput = {}) => write("cancelBooking", { bookingId: id, ...input }),
      confirm: async (booking: Requested) => decide(booking, { status: "confirmed" }),
      decline: async (booking: Requested, input: { reason?: string | undefined } = {}) =>
        decide(booking, { status: "declined", ...input })
    }),
    [write, decide]
  )
  return { bookings, ...result, ...calls, ...writes }
}

type Invited<Person> = Pick<OutputOf<BetterApp, "invite">, "bookings"> & { alreadyIn: Person[] }

const joinInvited = <Person>(answers: readonly Invited<Person>[]): Invited<Person> => ({
  bookings: answers.flatMap(({ bookings }) => bookings),
  alreadyIn: answers.flatMap(({ alreadyIn }) => alreadyIn)
})

function useEvent(eventId: string | null) {
  const { scheduling, about, data, result } = useRead("getEvent", eventId === null ? null : { eventId })
  const { write, writeGroups, writes } = useWrites(scheduling, about, [eventId ?? ""])
  const startTime = data?.event?.startTime
  const calls = useMemo(
    () => ({
      book: async (input: AnyInput = {}) =>
        write("book", {
          eventId,
          // Someone else's time zone isn't this browser's.
          ...(input.person ? {} : { timeZone: browserTimeZone() }),
          ...input,
          startTime
        }),
      invite: async ({ people, ...input }: { people: readonly unknown[] } & AnyInput) => {
        const answers = await writeGroups("invite", "people", people, { eventId, ...input })
        return answers && joinInvited(answers)
      },
      update: async (input: AnyInput) => write("updateEvent", { eventId, ...input }),
      cancel: async (input: AnyInput = {}) => write("cancelEvent", { eventId, ...input })
    }),
    [write, writeGroups, eventId, startTime]
  )
  return { event: data?.event ?? null, viewer: data?.viewer ?? nobody, ...result, ...calls, ...writes }
}

function useEvents(filter: ReadInput<BetterApp, "listEvents"> | null = {}) {
  const { scheduling, about, data, result } = usePages("listEvents", filter)
  const events = data?.events ?? none
  const { write, writes } = useWrites(scheduling, about, ["createEvent", ...events.map(({ id }) => id)])
  const calls = useMemo(
    () => ({
      create: async (input: unknown) => write("createEvent", input),
      update: async ({ id }: Listed, input: AnyInput) => write("updateEvent", { eventId: id, ...input }),
      cancel: async ({ id }: Listed, input: AnyInput = {}) => write("cancelEvent", { eventId: id, ...input })
    }),
    [write]
  )
  return { events, canCreate: data?.canCreate ?? false, ...result, ...calls, ...writes }
}

function useSeries(seriesId: string | null) {
  const { scheduling, about, data, result } = useRead("getSeries", seriesId === null ? null : { seriesId })
  const { write, writeGroups, writes } = useWrites(scheduling, about, [seriesId ?? ""])
  const calls = useMemo(
    () => ({
      book: async (input: AnyInput = {}) =>
        write("book", { seriesId, ...(input.person ? {} : { timeZone: browserTimeZone() }), ...input }),
      invite: async ({ people, ...input }: { people: readonly unknown[] } & AnyInput) => {
        const answers = await writeGroups("inviteToSeries", "people", people, { seriesId, ...input })
        return answers && joinInvited(answers)
      },
      addAttendees: async ({ people }: { people: readonly unknown[] }) => {
        const answers = await writeGroups("addSeriesAttendees", "people", people, { seriesId })
        return answers && { ...joinInvited(answers), noRoom: answers.flatMap(({ noRoom }) => noRoom) }
      },
      update: async (input: AnyInput) => write("updateSeries", { seriesId, ...input }),
      cancel: async (input: AnyInput = {}) => write("cancelSeries", { seriesId, ...input })
    }),
    [write, writeGroups, seriesId]
  )
  return { series: data?.series ?? null, viewer: data?.viewer ?? nobody, ...result, ...calls, ...writes }
}

function useSeriesList(filter: ReadInput<BetterApp, "listSeries"> | null = {}) {
  const { scheduling, about, data, result } = usePages("listSeries", filter)
  const series = data?.series ?? none
  const { write, writes } = useWrites(
    scheduling,
    about,
    series.map(({ id }) => id)
  )
  const calls = useMemo(
    () => ({
      update: async ({ id }: Listed, input: AnyInput) => write("updateSeries", { seriesId: id, ...input }),
      cancel: async ({ id }: Listed, input: AnyInput = {}) => write("cancelSeries", { seriesId: id, ...input })
    }),
    [write]
  )
  return { series, ...result, ...calls, ...writes }
}

/** For someone who sees who's in an event, and not what they booked. */
const onlyStaff = () => new BetterAppsClientError("FORBIDDEN", "Only hosts and managers can do this.", { status: 0 })

function useAttendees(
  target: AttendeesTarget | SeriesAttendeesTarget | null,
  filter: AttendeesFilter | SeriesAttendeesFilter = {}
) {
  // Both answer with a page of people, and take the same besides what they're about.
  const name = (target?.seriesId === undefined ? "listAttendees" : "listSeriesAttendees") as "listAttendees"
  const { scheduling, about, data, result } = usePages(
    name,
    target && ({ ...filter, ...target } as ReadInput<BetterApp, "listAttendees">)
  )
  const { eventId = "", seriesId } = target ?? {}
  const attendees = data?.attendees ?? none
  const { write, writeGroups, refuse, writes } = useWrites(scheduling, about, [
    eventId,
    ...attendees.map(({ bookingId }) => bookingId ?? "")
  ])
  const mark = useCallback(
    async (named: OfBooking | readonly OfBooking[], attended: boolean | null) => {
      const people = ("bookingId" in named ? [named] : named).map(({ bookingId }) => ({ bookingId, attended }))
      if (people.some(({ bookingId }) => bookingId === null)) {
        return refuse(onlyStaff())
      }
      const answers = await writeGroups("markAttendance", "attendees", people, { eventId })
      return answers && { attendees: answers.flatMap(({ attendees }) => attendees) }
    },
    [writeGroups, refuse, eventId]
  )
  const promote = useCallback(
    async ({ bookingId }: OfBooking) => {
      if (bookingId === null) {
        return refuse(onlyStaff())
      }
      return seriesId === undefined
        ? write("promoteBookingEvent", { bookingId, eventId })
        : write("promoteBooking", { bookingId })
    },
    [write, refuse, seriesId, eventId]
  )
  return { attendees, counts: data?.counts ?? null, ...result, mark, promote, ...writes }
}

function useEventType(eventTypeId: string | null) {
  const { scheduling, about, data, result } = useRead("getEventType", eventTypeId === null ? null : { eventTypeId })
  const { write, writes } = useWrites(scheduling, about, [eventTypeId ?? ""])
  const update = useCallback(
    async (input: AnyInput) => write("updateEventType", { eventTypeId, ...input }),
    [write, eventTypeId]
  )
  return { eventType: data?.eventType ?? null, viewer: data?.viewer ?? nobody, ...result, update, ...writes }
}

function useEventTypes(filter: ReadInput<BetterApp, "listEventTypes"> | null = {}) {
  const { scheduling, about, data, result } = usePages("listEventTypes", filter)
  const eventTypes = data?.eventTypes ?? none
  const { write, writes } = useWrites(scheduling, about, ["createEventType", ...eventTypes.map(({ id }) => id)])
  const calls = useMemo(
    () => ({
      create: async (input: unknown) => write("createEventType", input),
      update: async ({ id }: Listed, input: AnyInput) => write("updateEventType", { eventTypeId: id, ...input })
    }),
    [write]
  )
  return { eventTypes, canCreate: data?.canCreate ?? false, ...result, ...calls, ...writes }
}

function useBusyTimes(input: ReadInput<BetterApp, "listBusyTimes"> | null) {
  const { data, result } = useRead("listBusyTimes", input)
  return { busyTimes: data?.busyTimes ?? none, ...result }
}

function useSchedules(userId?: string | null) {
  const { scheduling, about, data, result } = useRead("listSchedules", userId === null ? null : { userId })
  const schedules = data?.schedules ?? none
  const { write, writes } = useWrites(scheduling, about, ["createSchedule", ...schedules.map(({ id }) => id)])
  const calls = useMemo(
    () => ({
      create: async (input: AnyInput) =>
        write("createSchedule", { ...(userId === undefined || userId === null ? {} : { userId }), ...input }),
      update: async ({ id }: Listed, input: AnyInput) => write("updateSchedule", { scheduleId: id, ...input }),
      remove: async ({ id }: Listed) =>
        (await write("deleteSchedule", { scheduleId: id })) ? { scheduleId: id } : null
    }),
    [write, userId]
  )
  return { schedules, canManage: data?.canManage ?? false, ...result, ...calls, ...writes }
}

function useSchedule(scheduleId: string | null) {
  const { scheduling, about, data, result } = useRead("getSchedule", scheduleId === null ? null : { scheduleId })
  const { write, writes } = useWrites(scheduling, about, [scheduleId ?? ""])
  const calls = useMemo(
    () => ({
      update: async (input: AnyInput) => write("updateSchedule", { scheduleId, ...input }),
      remove: async () => ((await write("deleteSchedule", { scheduleId })) ? { scheduleId } : null)
    }),
    [write, scheduleId]
  )
  return { schedule: data?.schedule ?? null, canManage: data?.canManage ?? false, ...result, ...calls, ...writes }
}

const hooks = {
  useAvailability,
  useBooking,
  useBookings,
  useEvent,
  useEvents,
  useSeries,
  useSeriesList,
  useAttendees,
  useEventType,
  useEventTypes,
  useBusyTimes,
  useSchedules,
  useSchedule
}

/**
 * Makes the hooks for an app. Call it once, outside any component, with `typeof app` for the app's own schemas, and
 * export what it returns:
 *
 * `export const { useAvailability, useBooking } = createSchedulingHooks<typeof app>()`
 *
 * Only the type comes from the app, so nothing from its server reaches the page.
 */
export function createSchedulingHooks<App = BetterApp>(): SchedulingHooks<App> {
  // They're the same for every app. What one keeps with its bookings is only in the types.
  return hooks as unknown as SchedulingHooks<App>
}
