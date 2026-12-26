// What each call takes and answers, typed by the app's own schemas.
import type { ShownBooking } from "./access.js"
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
  CancelSeriesInput,
  CreateEventInput,
  CreateEventTypeInput,
  CreateResourceInput,
  CreateScheduleInput,
  GetAvailabilityInput,
  InviteInput,
  InviteToSeriesInput,
  ListAttendeesInput,
  ListBookingsInput,
  ListEventsInput,
  ListEventTypesInput,
  ListSeriesAttendeesInput,
  ListSeriesInput,
  MarkAttendanceInput,
  PromoteBookingEventInput,
  PromoteBookingInput,
  RequestRescheduleInput,
  RescheduleBookingInput,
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
  Schedule,
  ScheduledEvent,
  Slot,
  Viewer
} from "./records.js"
import type { RemovalStep } from "./removePeople.js"

type BookingAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = Omit<ShownBooking, "booking" | "events"> & {
  booking: Booking<DataOf<Fields>>
  /** The booking's dates, the soonest first. */
  events: BookingEvent<DataOf<Data>>[]
}

type EventAnswer<Data extends MaybeSchema, Fields extends MaybeSchema> = {
  event: ScheduledEvent<DataOf<Data>, DataOf<Fields>>
  viewer: Viewer
}

type SeriesAnswer<Data extends MaybeSchema> = { series: EventSeries<DataOf<Data>>; viewer: Viewer }

type InviteAnswer<Fields extends MaybeSchema> = {
  bookings: Booking<DataOf<Fields>>[]
  /** Who had a place or an invitation before, as they were sent. They aren't told again. */
  alreadyIn: InviteInput["people"][number][]
}

type EventTypeAnswer<TypeData extends MaybeSchema> = { eventType: EventType<DataOf<TypeData>>; viewer: Viewer }

type Call<Input, Output> = { input: Input; output: Output }

export type SchedulingCalls<
  TypeData extends MaybeSchema = MaybeSchema,
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = {
  listEventTypes: Call<
    ListEventTypesInput | undefined,
    {
      eventTypes: (EventType<DataOf<TypeData>> & { viewer: Viewer })[]
      /** Whether the caller can make one that they host themselves. */
      canCreate: boolean
      cursor: string | null
    }
  >
  createEventType: Call<CreateEventTypeInput<DataInput<TypeData, "data">>, { eventType: EventType<DataOf<TypeData>> }>
  getEventType: Call<{ eventTypeId: string }, EventTypeAnswer<TypeData>>
  updateEventType: Call<UpdateEventTypeInput<DataInput<TypeData, "data">>, EventTypeAnswer<TypeData>>
  getAvailability: Call<GetAvailabilityInput, { slots: Slot[] }>
  listEvents: Call<
    ListEventsInput<Data> | undefined,
    {
      events: (ScheduledEvent<DataOf<Data>, DataOf<Fields>> & { viewer: Viewer })[]
      /** Whether the caller can make an event that they host themselves. */
      canCreate: boolean
      cursor: string | null
    }
  >
  createEvent: Call<
    CreateEventInput<DataInput<Data, "data">>,
    EventAnswer<Data, Fields> & {
      /** What it's the first date of, when it repeats. */
      seriesId: string | null
      /** What its hosts and resources already have at that time, on every date of it. */
      overlaps: Overlap[]
    }
  >
  getEvent: Call<{ eventId: string }, EventAnswer<Data, Fields>>
  updateEvent: Call<UpdateEventInput<DataInput<Data, "data">>, EventAnswer<Data, Fields> & { overlaps: Overlap[] }>
  cancelEvent: Call<{ eventId: string; reason?: string | undefined }, EventAnswer<Data, Fields>>
  invite: Call<InviteInput, InviteAnswer<Fields>>
  listAttendees: Call<ListAttendeesInput, AttendeePage<DataOf<Fields>>>
  markAttendance: Call<MarkAttendanceInput, { attendees: Attendee<DataOf<Fields>>[] }>
  listSeries: Call<
    ListSeriesInput<Data> | undefined,
    { series: (EventSeries<DataOf<Data>> & { viewer: Viewer })[]; cursor: string | null }
  >
  getSeries: Call<{ seriesId: string }, SeriesAnswer<Data>>
  updateSeries: Call<
    UpdateSeriesInput<DataInput<Data, "data">>,
    SeriesAnswer<Data> & {
      /** What its hosts and resources already have at the new times, on every date that changed. */
      overlaps: Overlap[]
    }
  >
  cancelSeries: Call<CancelSeriesInput, SeriesAnswer<Data>>
  inviteToSeries: Call<InviteToSeriesInput, InviteAnswer<Fields>>
  listSeriesAttendees: Call<ListSeriesAttendeesInput, SeriesAttendeePage<DataOf<Fields>>>
  addSeriesAttendees: Call<
    AddSeriesAttendeesInput<DataInput<Fields, "additionalFields">>,
    {
      bookings: Booking<DataOf<Fields>>[]
      /** Who was in it, had asked to be, or was invited, as they were sent. They aren't told again. */
      alreadyIn: AddedPerson[]
      /** Who didn't fit, as they were sent. */
      noRoom: AddedPerson[]
    }
  >
  listBookings: Call<
    ListBookingsInput<Data, Fields> | undefined,
    { bookings: BookingAnswer<Data, Fields>[]; cursor: string | null }
  >
  book: Call<
    BookInput<DataInput<Fields, "additionalFields">>,
    {
      booking: Booking<DataOf<Fields>>
      events: BookingEvent<DataOf<Data>>[]
      /** Opens the booking without an account. `null` when a host or manager booked for someone else. */
      key: string | null
      /** What a host or manager booked over. */
      overlaps: Overlap[]
    }
  >
  getBooking: Call<BookingRef, BookingAnswer<Data, Fields>>
  updateBooking: Call<
    UpdateBookingInput<DataInput<Fields, "additionalFields">>,
    BookingAnswer<Data, Fields> & {
      /** The new one, when another address replaced the key that was sent. */
      key?: string
    }
  >
  cancelBooking: Call<CancelBookingInput, BookingAnswer<Data, Fields>>
  rescheduleBooking: Call<RescheduleBookingInput, BookingAnswer<Data, Fields> & { overlaps: Overlap[] }>
  requestReschedule: Call<RequestRescheduleInput, BookingAnswer<Data, Fields>>
  cancelBookingEvent: Call<CancelBookingEventInput, BookingAnswer<Data, Fields>>
  answerBookingEvent: Call<AnswerBookingEventInput, BookingAnswer<Data, Fields>>
  answerInvitation: Call<AnswerInvitationInput, BookingAnswer<Data, Fields>>
  answerRequest: Call<AnswerRequestInput, BookingAnswer<Data, Fields>>
  promoteBooking: Call<PromoteBookingInput, BookingAnswer<Data, Fields>>
  promoteBookingEvent: Call<PromoteBookingEventInput, BookingAnswer<Data, Fields>>
  listSchedules: Call<{ userId?: string | undefined } | undefined, { schedules: Schedule[]; canManage: boolean }>
  createSchedule: Call<CreateScheduleInput, { schedule: Schedule }>
  getSchedule: Call<{ scheduleId: string }, { schedule: Schedule; canManage: boolean }>
  updateSchedule: Call<UpdateScheduleInput, { schedule: Schedule }>
  deleteSchedule: Call<{ scheduleId: string }, void>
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
