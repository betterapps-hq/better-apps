// What each call takes and answers, typed by the app's own schemas.
import type { AttendeePage, SeriesAttendeePage } from "./attendees.js"
import type {
  AddedPerson,
  AddSeriesAttendeesInput,
  AnswerBookingEventInput,
  AnswerInvitationInput,
  AnswerRequestInput,
  BookingRef,
  BookInput,
  CancelBookingEventInput,
  CancelBookingInput,
  CancelEventInput,
  CancelSeriesInput,
  CreateEventInput,
  CreateEventTypeInput,
  CreateResourceInput,
  CreateScheduleInput,
  EventRef,
  EventTypeRef,
  GetAvailabilityInput,
  InviteInput,
  InviteToSeriesInput,
  ListAttendeesInput,
  ListBookingsInput,
  ListBusyTimesInput,
  ListEventsInput,
  ListEventTypesInput,
  ListSeriesAttendeesInput,
  ListSchedulesInput,
  ListSeriesInput,
  MarkAttendanceInput,
  PromoteBookingEventInput,
  PromoteBookingInput,
  RequestRescheduleInput,
  RescheduleBookingInput,
  ScheduleRef,
  SeriesRef,
  UpdateBookingInput,
  UpdateEventInput,
  UpdateEventTypeInput,
  UpdateResourceInput,
  UpdateScheduleInput,
  UpdateSeriesInput
} from "./callInputs.js"
import type { DataInput, DataOf, MaybeSchema } from "./data.js"
import type {
  Attendee,
  Booking,
  BookingEvent,
  EventSeries,
  EventType,
  Overlap,
  Resource,
  ResourceBusyTime,
  Schedule,
  ScheduledEvent,
  Slot,
  Viewer
} from "./records.js"
import type { RemovalStep } from "./removePeople.js"

export type BookingAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  booking: Booking<DataOf<Fields>>
  /** The booking's dates, the soonest first. */
  events: BookingEvent<DataOf<Data>>[]
  /** What the caller can do with it. */
  viewer: Viewer
}

export type EventAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  event: ScheduledEvent<DataOf<Data>, DataOf<Fields>>
  /** What the caller can do with it. */
  viewer: Viewer
}

export type CreateEventAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = EventAnswer<Data, Fields> & {
  /** What it's the first date of, when it repeats. */
  seriesId: string | null
  /** What its hosts and resources already have at that time, on every date of it. */
  overlaps: Overlap[]
}

export type UpdateEventAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = EventAnswer<Data, Fields> & {
  /** What its hosts and resources already have at the time it has now. */
  overlaps: Overlap[]
}

export type EventPage<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  events: (ScheduledEvent<DataOf<Data>, DataOf<Fields>> & {
    /** What the caller can do with it. */
    viewer: Viewer
  })[]
  /** Whether the caller can make an event that they host themselves. */
  canCreate: boolean
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

export type SeriesAnswer<Data extends MaybeSchema> = {
  series: EventSeries<DataOf<Data>>
  /** What the caller can do with it. */
  viewer: Viewer
}

export type UpdateSeriesAnswer<Data extends MaybeSchema> = SeriesAnswer<Data> & {
  /** What its hosts and resources already have at the new times, on every date that changed. */
  overlaps: Overlap[]
}

export type SeriesPage<Data extends MaybeSchema> = {
  series: (EventSeries<DataOf<Data>> & {
    /** What the caller can do with it. */
    viewer: Viewer
  })[]
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

export type AddSeriesAttendeesAnswer<Fields extends MaybeSchema> = {
  /** The bookings of whoever got a place. */
  bookings: Booking<DataOf<Fields>>[]
  /**
   * Who was in it, had asked to be, or was invited, as they were sent, with the `email` in lower case. They aren't told
   * again.
   */
  alreadyIn: AddedPerson[]
  /** Who didn't fit, as they were sent, with the `email` in lower case. */
  noRoom: AddedPerson[]
}

export type InviteAnswer<Fields extends MaybeSchema> = {
  /** The bookings of whoever was invited. */
  bookings: Booking<DataOf<Fields>>[]
  /**
   * Who had a place or an invitation before, as they were sent, with the `email` in lower case. They aren't told again.
   */
  alreadyIn: InviteInput["people"][number][]
}

export type EventTypeAnswer<TypeData extends MaybeSchema> = {
  eventType: EventType<DataOf<TypeData>>
  /** What the caller can do with it. */
  viewer: Viewer
}

export type EventTypePage<TypeData extends MaybeSchema> = {
  eventTypes: (EventType<DataOf<TypeData>> & {
    /** What the caller can do with it. */
    viewer: Viewer
  })[]
  /** Whether the caller can make one that they host themselves. */
  canCreate: boolean
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

export type BookingPage<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  bookings: {
    booking: Booking<DataOf<Fields>>
    /**
     * Up to 10 of the booking's dates: the one it's listed by, the ones after it in the list's order, and then its
     * others. `getBooking` has them all.
     */
    events: BookingEvent<DataOf<Data>>[]
    /** What the caller can do with it. */
    viewer: Viewer
  }[]
  /** Asks for the next page. `null` on the last one. */
  cursor: string | null
}

export type BookAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  booking: Booking<DataOf<Fields>>
  /** The booking's dates, the soonest first. */
  events: BookingEvent<DataOf<Data>>[]
  /**
   * Opens the booking without an account, in the `Booking-Key` header. `null` when a host or manager booked for someone
   * else.
   */
  key: string | null
  /** What a host or manager booked over. */
  overlaps: Overlap[]
}

export type UpdateBookingAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = BookingAnswer<Data, Fields> & {
  /** The new one, when another address replaced the key that was sent. */
  key?: string
}

export type RescheduleBookingAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = BookingAnswer<
  Data,
  Fields
> & {
  /** What a host or manager moved it over. */
  overlaps: Overlap[]
}

export type BusyTimePage = {
  /** The soonest first. */
  busyTimes: ResourceBusyTime[]
  /** Asks for the next page, which goes on in time. `null` on the last one. */
  cursor: string | null
}

export type ScheduleAnswer = {
  schedule: Schedule
  /** Whether the caller can change it. */
  canManage: boolean
}

export type ListSchedulesAnswer = {
  /** The default one first. */
  schedules: Schedule[]
  /** Whether the caller can change them, and add others. */
  canManage: boolean
}

type Call<Input, Output> = { input: Input; output: Output }

export type SchedulingCalls<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = {
  listEventTypes: Call<ListEventTypesInput | undefined, EventTypePage<TypeData>>
  createEventType: Call<
    CreateEventTypeInput<DataInput<TypeData, "metadata">>,
    { eventType: EventType<DataOf<TypeData>> }
  >
  getEventType: Call<EventTypeRef, EventTypeAnswer<TypeData>>
  updateEventType: Call<UpdateEventTypeInput<DataInput<TypeData, "metadata">>, EventTypeAnswer<TypeData>>
  getAvailability: Call<GetAvailabilityInput, { slots: Slot[] }>
  listBusyTimes: Call<ListBusyTimesInput, BusyTimePage>
  listEvents: Call<ListEventsInput<Data> | undefined, EventPage<Data, Fields>>
  createEvent: Call<CreateEventInput<DataInput<Data, "metadata">>, CreateEventAnswer<Data, Fields>>
  getEvent: Call<EventRef, EventAnswer<Data, Fields>>
  updateEvent: Call<UpdateEventInput<DataInput<Data, "metadata">>, UpdateEventAnswer<Data, Fields>>
  cancelEvent: Call<CancelEventInput, EventAnswer<Data, Fields>>
  invite: Call<InviteInput, InviteAnswer<Fields>>
  listAttendees: Call<ListAttendeesInput, AttendeePage<DataOf<Fields>>>
  markAttendance: Call<MarkAttendanceInput, { attendees: Attendee<DataOf<Fields>>[] }>
  listSeries: Call<ListSeriesInput<Data> | undefined, SeriesPage<Data>>
  getSeries: Call<SeriesRef, SeriesAnswer<Data>>
  updateSeries: Call<UpdateSeriesInput<DataInput<Data, "metadata">>, UpdateSeriesAnswer<Data>>
  cancelSeries: Call<CancelSeriesInput, SeriesAnswer<Data>>
  inviteToSeries: Call<InviteToSeriesInput, InviteAnswer<Fields>>
  listSeriesAttendees: Call<ListSeriesAttendeesInput, SeriesAttendeePage<DataOf<Fields>>>
  addSeriesAttendees: Call<
    AddSeriesAttendeesInput<DataInput<Fields, "additionalFields">>,
    AddSeriesAttendeesAnswer<Fields>
  >
  listBookings: Call<ListBookingsInput<Data, Fields> | undefined, BookingPage<Data, Fields>>
  book: Call<BookInput<DataInput<Fields, "additionalFields">>, BookAnswer<Data, Fields>>
  getBooking: Call<BookingRef, BookingAnswer<Data, Fields>>
  updateBooking: Call<UpdateBookingInput<DataInput<Fields, "additionalFields">>, UpdateBookingAnswer<Data, Fields>>
  cancelBooking: Call<CancelBookingInput, BookingAnswer<Data, Fields>>
  rescheduleBooking: Call<RescheduleBookingInput, RescheduleBookingAnswer<Data, Fields>>
  requestReschedule: Call<RequestRescheduleInput, BookingAnswer<Data, Fields>>
  cancelBookingEvent: Call<CancelBookingEventInput, BookingAnswer<Data, Fields>>
  answerBookingEvent: Call<AnswerBookingEventInput, BookingAnswer<Data, Fields>>
  answerInvitation: Call<AnswerInvitationInput, BookingAnswer<Data, Fields>>
  answerRequest: Call<AnswerRequestInput, BookingAnswer<Data, Fields>>
  promoteBooking: Call<PromoteBookingInput, BookingAnswer<Data, Fields>>
  promoteBookingEvent: Call<PromoteBookingEventInput, BookingAnswer<Data, Fields>>
  listSchedules: Call<ListSchedulesInput | undefined, ListSchedulesAnswer>
  createSchedule: Call<CreateScheduleInput, { schedule: Schedule }>
  getSchedule: Call<ScheduleRef, ScheduleAnswer>
  updateSchedule: Call<UpdateScheduleInput, { schedule: Schedule }>
  deleteSchedule: Call<ScheduleRef, void>
  createResource: Call<CreateResourceInput | undefined, { resource: Resource }>
  updateResource: Call<UpdateResourceInput, { resource: Resource }>
  deleteResource: Call<{ resourceId: string }, void>
  getBookingKeys: Call<{ bookingIds: readonly string[] }, { keys: Record<string, string> }>
  moveUser: Call<{ fromUserId: string; toUserId: string }, RemovalStep>
  removeUser: Call<{ userId: string; orgId?: string | undefined }, RemovalStep>
  /** The address, as `id`. */
  removePerson: Call<{ id: string; orgId?: string | undefined }, RemovalStep>
  removeOrganization: Call<{ orgId: string }, RemovalStep>
}
