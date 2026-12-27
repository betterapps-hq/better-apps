// What the calls take. `Time` is a `Date` or ISO text for a caller, and a `Date` for a before hook.
import type { DataFilter, MaybeSchema, OneOrMore } from "./data.js"
import type {
  Answer,
  AvailabilityMethod,
  BookingStatus,
  DateOverride,
  EventStatus,
  Reminder,
  Waitlist,
  WeeklyHours
} from "./records.js"

/** A moment, as a `Date` or ISO text. */
export type When = Date | string

type HoursInput = {
  /** What people see it called. */
  name: string
  /** The time zone the hours are in, such as `Europe/London`. */
  timeZone: string
  /**
   * The hours on each day of the week, as local times from `00:00` to `24:00`, such as
   * `{ "MO": [["09:00", "12:00"], ["13:00", "17:00"]] }`. A day that's left out has none.
   */
  hours: WeeklyHours
  /** Other hours on some dates, or days off. */
  overrides?: readonly DateOverride[] | undefined
}

/** A person's hours. */
export type PersonScheduleInput = HoursInput & {
  /** Whose hours they are: the caller's own, unless it's given, and nobody's with `null`, for a location. */
  userId?: string | undefined
  /** Whether event types use it unless they name another. Someone has one default at most. */
  isDefault: boolean
  /** The most they host in a day, of everything. It only counts on their default schedule. */
  maxPerDay?: number | null | undefined
  orgId?: undefined
}

/** When a location is open. */
export type LocationScheduleInput = HoursInput & {
  /** Whose hours they are: the caller's own, unless it's given, and nobody's with `null`, for a location. */
  userId: null
  /** Which organization it's in. Only for the app's own server code. */
  orgId?: string | null | undefined
  isDefault?: false | undefined
  maxPerDay?: null | undefined
}

export type CreateScheduleInput = PersonScheduleInput | LocationScheduleInput

/** One schedule. */
export type ScheduleRef = {
  /** The schedule's id. */
  scheduleId: string
}

export type ListSchedulesInput =
  | {
      /** Whose to list: the caller's own, unless it's given, and with `null` those of an organization's locations. */
      userId?: string | undefined
      orgId?: undefined
    }
  | {
      /** Whose to list: the caller's own, unless it's given, and with `null` those of an organization's locations. */
      userId: null
      /** Which organization they're in. Only for the app's own server code. */
      orgId?: string | null | undefined
    }

/** `isDefault` and `maxPerDay` are about a person, so a location's hours have neither. */
export type UpdateScheduleInput = ScheduleRef & Partial<Omit<PersonScheduleInput, "userId" | "orgId">>

export type EventTypeHostInput = {
  /** The host's id, as a user. */
  userId: string
  /** The schedule they're booked by. Their default one, unless it's given. */
  scheduleId?: string | null | undefined
  /** Whether they attend every time, next to one of the others. */
  isFixed?: boolean | undefined
  /** The group they're in, by a name of your own. One host from each group attends. */
  group?: string | null | undefined
}

type EventTypeInput<Time> = {
  /** What people see it called. */
  title: string
  /** What it's about, as text. */
  description?: string | null | undefined
  /** Who hosts. Whoever makes it, unless it's given. */
  hosts?: readonly EventTypeHostInput[] | undefined
  /** How its hosts share the bookings. One of them attends, unless it's given. */
  availabilityMethod?: AvailabilityMethod | undefined
  /** Where it is, as text. */
  location?: string | null | undefined
  /** The hours of the location it's at. A slot has to be inside those too. */
  scheduleId?: string | null | undefined
  /** What each event that's booked from it uses, such as a room. A slot is only open when all of it is free. */
  resourceIds?: readonly string[] | undefined
  /** How many minutes it lasts. 30 by default. */
  durationMinutes?: number | undefined
  /** Minutes from one start time to the next. The same as `durationMinutes`, by default. */
  intervalMinutes?: number | null | undefined
  /** Minutes kept free before it. 0 by default. */
  bufferBefore?: number | undefined
  /** Minutes kept free after it. 0 by default. */
  bufferAfter?: number | undefined
  /** Minutes before the start that booking closes. 60 by default. */
  minimumBookingNotice?: number | undefined
  /** How many days ahead it can be booked. 60 by default. */
  availableDaysInFuture?: number | undefined
  /** How many of these a host takes in a day. There's no limit, unless it's given. */
  maxPerDay?: number | null | undefined
  /**
   * When it can be booked, inside each host's own hours, such as `{ "MO": [["09:00", "12:00"]] }`. All of those, unless
   * it's given.
   */
  hours?: WeeklyHours | null | undefined
  /** How someone's own appointments repeat, by an `RRULE` with no end, such as `FREQ=WEEKLY`. */
  recurrence?: string | null | undefined
  /** How many dates someone can book at once, when it has a `recurrence`. 1 by default. */
  maxOccurrences?: number | undefined
  /** When booking opens. */
  opensAt?: Time | null | undefined
  /** When booking closes. */
  closesAt?: Time | null | undefined
  /** The most people at one time. Each time is for one booking, unless it's given. */
  capacity?: number | null | undefined
  /** Whether a booking waits for a host to say yes. */
  requiresConfirmation?: boolean | undefined
  /** The minutes a host has to answer. Until the start, unless it's given. */
  confirmWithin?: number | null | undefined
  /** Minutes before the start until which whoever booked can move it. 0 by default. */
  minimumRescheduleNotice?: number | undefined
  /** Minutes before the start until which whoever booked can cancel it. 0 by default. */
  minimumCancellationNotice?: number | undefined
  /** Whether whoever booked can't move it. Its hosts and managers still can. */
  disableRescheduling?: boolean | undefined
  /** Whether whoever booked can't cancel it. Its hosts and managers still can. */
  disableCancelling?: boolean | undefined
  /** When its hosts and the people in it are reminded. */
  reminders?: readonly Reminder[] | undefined
  /** Whether anyone can see and book it, also without an account. */
  isPublic?: boolean | undefined
  /** Whether the people in one see each other's names. */
  showAttendees?: boolean | undefined
  /** Whether everyone who can see it sees its `location` before they book. */
  isLocationPublic?: boolean | undefined
  /** Whether it takes no new bookings for now. */
  isPaused?: boolean | undefined
  /** Whether the people in it don't get its hosts' email addresses. */
  hideHostEmail?: boolean | undefined
}

export type CreateEventTypeInput<Data = { metadata?: Record<string, unknown> }, Time = When> = EventTypeInput<Time> &
  Data & {
    /** Which organization it's for. Only for the app's own server code. */
    orgId?: string | null | undefined
  }

/** One event type. */
export type EventTypeRef = {
  /** The event type's id. */
  eventTypeId: string
}

export type UpdateEventTypeInput<Data = { metadata?: Record<string, unknown> }, Time = When> = EventTypeRef & {
  /** Whether it takes no new bookings and is out of the list. What's booked stays. */
  isArchived?: boolean | undefined
} & Partial<EventTypeInput<Time> & Data>

/** One page of a longer list. */
export type PageInput = {
  /** The `cursor` of the page before. */
  cursor?: string | undefined
  /** The most in a page. 50 by default, and 100 at most. */
  limit?: number | undefined
}

export type ListEventTypesInput = PageInput & {
  /** `true` lists the archived ones, in place of the others. */
  isArchived?: boolean | undefined
  /** Only those that use this resource, such as a room, or one of these. */
  resourceId?: OneOrMore<string> | undefined
  /**
   * Whose to list. The caller's own organization's, unless it's given. In an app with organizations, someone who isn't
   * signed in has to name one, or the list is empty.
   */
  orgId?: string | undefined
}

/** When people can book an event type. */
export type EventTypeTimesInput<Time = When> = {
  /** The event type to book, or a list of them. */
  eventTypeId: string | readonly string[]
  userIds?: undefined
  durationMinutes?: undefined
  /** The start of the time to look in. */
  from: Time
  /** The end of the time to look in, up to 62 days later. */
  to: Time
  /** Only the slots this host would take. For hosts and managers. */
  hostId?: string | undefined
  /**
   * With an `eventTypeId`, other resources than its own, for hosts and managers. Without one, the resources that all
   * have to be free.
   */
  resourceIds?: readonly string[] | undefined
  /** Members of the organization who come along, and who all have to be free. */
  attendeeIds?: readonly string[] | undefined
  /** The booking that moves, so its own time doesn't block it. */
  bookingId?: string | undefined
  /** Which of its dates moves. Required when it has several. */
  eventId?: string | undefined
  /** The booking's `key`, from `book` or from a link the app sent, for whoever has no account. */
  key?: string | undefined
}

/**
 * When people and resources are free: one, or several that all are. For themselves and the members of their
 * organization.
 */
export type PeopleTimesInput<Time = When> = (
  | {
      /** The people who all have to be free: the caller, or members of their organization. */
      userIds: readonly string[]
      resourceIds?: readonly string[] | undefined
    }
  | { userIds?: undefined; resourceIds: readonly string[] }
) & {
  eventTypeId?: undefined
  hostId?: undefined
  attendeeIds?: undefined
  bookingId?: undefined
  eventId?: undefined
  key?: undefined
  /** The start of the time to look in. */
  from: Time
  /** The end of the time to look in. */
  to: Time
  /** How many minutes each slot is. Without it, each is as long as they're all free. */
  durationMinutes?: number | undefined
}

export type GetAvailabilityInput<Time = When> = EventTypeTimesInput<Time> | PeopleTimesInput<Time>

/** Which rooms or other resources to ask about, and when. */
export type ListBusyTimesInput = {
  /** The resources, up to 100. */
  resourceIds: readonly string[]
  /** The start of the time to look in. */
  from: When
  /** The end of the time to look in. A long time comes in pages. */
  to: When
  /** The `cursor` of the page before. */
  cursor?: string | undefined
}

/** Someone else to book for: a member of the organization, or anyone by name. */
export type PersonInput =
  | {
      /** A member of the organization. When what's booked isn't in one, only the app's server can send this. */
      userId: string
      name?: undefined
      email?: undefined
    }
  | {
      userId?: undefined
      /** What people call them. */
      name: string
      /** Their email address. */
      email?: string | undefined
    }

type OpenSlot<Time> = {
  /** The event type to book an open slot of. */
  eventTypeId: string
  eventId?: undefined
  seriesId?: undefined
  /**
   * When the slot starts. With an `eventId`, it's the start that was shown, so nobody signs up for a time they haven't
   * seen.
   */
  startTime: Time
  /**
   * The host whose slot it is, when `getAvailability` was asked for one host's. For hosts, managers and server code.
   */
  hostId?: string | undefined
  /** Other resources than the event type's own, such as another room. For hosts, managers and server code. */
  resourceIds?: readonly string[] | undefined
  /**
   * Members of the organization who come along. Only another member, or server code, can name them. Each of them gets a
   * booking of their own.
   */
  attendeeIds?: readonly string[] | undefined
  /** How many times over, when the event type has a `recurrence`. `startTime` is the first. */
  recurrenceCount?: number | undefined
}

type PlaceInEvent<Time> = {
  /** The event to book a place in. */
  eventId: string
  eventTypeId?: undefined
  seriesId?: undefined
  /** The start that was shown, so nobody signs up for a time they haven't seen. */
  startTime?: Time | undefined
  hostId?: undefined
  resourceIds?: undefined
  attendeeIds?: undefined
  recurrenceCount?: undefined
}

type EveryDate = {
  /** The series to book every date of that's left. */
  seriesId: string
  eventTypeId?: undefined
  eventId?: undefined
  startTime?: undefined
  hostId?: undefined
  resourceIds?: undefined
  attendeeIds?: undefined
  recurrenceCount?: undefined
}

/**
 * Books an open slot of an event type, a place in an event that's on the calendar, or every date of a series that's
 * left.
 */
export type BookInput<Fields = { additionalFields?: Record<string, unknown> }, Time = When> = (
  | OpenSlot<Time>
  | PlaceInEvent<Time>
  | EveryDate
) & {
  /** Books the other dates when some are taken or full. Without it, nothing is booked then. */
  skipTaken?: boolean | undefined
  /** The name of whoever books. The one their account has, unless it's given. Without an account, they have to give one. */
  name?: string | undefined
  /** Their email address. The one their account has, unless it's given. Without an account, they have to give one. */
  email?: string | undefined
  /** Their time zone, such as `Europe/London`. */
  timeZone?: string | undefined
  /** Books for someone else, in place of `name` and `email`. For hosts, managers and server code. */
  person?: PersonInput | undefined
  /** Waits for a place in what's full. Without it, nobody joins a waitlist. */
  waitlist?: boolean | undefined
  /** Books over whatever is in the way, and past the seats. For hosts, managers and server code. */
  allowConflicts?: boolean | undefined
  /** A random key, such as a UUID. Sent twice with the same one, it's booked once. */
  idempotencyKey?: string | undefined
} & Fields

/** Someone without an account opens their booking with its `key`. */
export type BookingRef = {
  /** The booking's id. */
  bookingId: string
  /** The booking's `key`, from `book` or from a link the app sent, for whoever has no account. */
  key?: string | undefined
}

export type UpdateBookingInput<Fields = { additionalFields?: Record<string, unknown> }> = BookingRef & {
  /** The name of whoever booked. */
  name?: string | undefined
  /** Their email address. A new one replaces the booking's `key`, and the old one stops working. */
  email?: string | undefined
  /** Their time zone, such as `Europe/London`. */
  timeZone?: string | undefined
} & Partial<Fields>

/** Where a date moves to: another open slot, or another date of the same series, with the start that was shown. */
export type NewTime<Time = When> =
  | {
      /** When it moves to. With a `toEventId`, it's the start that was shown, and optional. */
      startTime: Time
      toEventId?: undefined
    }
  | {
      /** The other date of the same series that it moves to. */
      toEventId: string
      startTime?: Time | undefined
    }

/** Another time that someone would like. */
type TimeInput<Time> = {
  /** When it would start. */
  startTime: Time
  /** When it would end. It's as long as the event, unless it's given. */
  endTime?: Time | undefined
}

export type RescheduleBookingInput<Time = When> = BookingRef & {
  /** The date that moves, also when there's only one. */
  eventId: string
  /** Why, for the people in it to read. */
  reason?: string | undefined
  /** Moves it over whatever is in the way. For hosts, managers and server code. */
  allowConflicts?: boolean | undefined
} & NewTime<Time>

export type RequestRescheduleInput<Time = When> = {
  /** The booking's id. */
  bookingId: string
  /** The id of the date to move. */
  eventId: string
  /** `maybe` keeps the old time meanwhile, `no` frees it, and `yes` takes back a `maybe`. */
  answer: Answer
  /** What to say with it, for whoever booked to read. */
  comment?: string | undefined
  /** Another time to offer them. */
  proposedTime?: TimeInput<Time> | undefined
}

export type CancelBookingInput = BookingRef & {
  /** The id of the first date to cancel, with the later ones. Every date, unless it's given. */
  fromEventId?: string | undefined
  /** Why, for the people in it to read. */
  reason?: string | undefined
}

/** The same for one date. */
export type CancelBookingEventInput = BookingRef & {
  /** The id of the date to cancel. */
  eventId: string
  /** Why, for the people in it to read. */
  reason?: string | undefined
}

export type AnswerInvitationInput<Time = When> = BookingRef & {
  /** Whether they're coming. */
  answer: Answer
  /** What they want to say with it, for the hosts to read. */
  comment?: string | undefined
  /** Another time they'd like, with a `maybe` or a `no`. It's as long as the event unless it has an `endTime`. */
  proposedTime?: TimeInput<Time> | undefined
  /** Their time zone, such as `Europe/London`. */
  timeZone?: string | undefined
}

/** The same for one date. Someone who booked it can say `yes`, which keeps the time when a host asked for another. */
export type AnswerBookingEventInput<Time = When> = AnswerInvitationInput<Time> & {
  /** The id of the date it's about. */
  eventId: string
}

export type AnswerRequestInput = {
  /** The booking's id. */
  bookingId: string
  /** The `requestId` the booking had when it was shown, so nobody says yes to a time they haven't seen. */
  requestId: string
  /** `confirmed` says yes to it, and `declined` says no. */
  status: "confirmed" | "declined"
  /** Why it was declined. */
  reason?: string | undefined
}

/** How people wait for a place. What's left out is the app's default. */
export type WaitlistInput = { [Setting in keyof Waitlist]?: Waitlist[Setting] | undefined }

/** Gives someone on the waitlist a place on every date they're waiting for, or in the series booked as a whole. */
export type PromoteBookingInput = {
  /** The booking's id. */
  bookingId: string
}

/** The same for one date. */
export type PromoteBookingEventInput = PromoteBookingInput & {
  /** The id of the date they get a place on. */
  eventId: string
}

type EventInput<Time> = {
  /** What people see it called. */
  title: string
  /** A moment, or local time such as `2027-01-12T18:00`, which is read in the event's `timeZone`. */
  startTime: Time
  /** Who hosts it. Whoever makes it, unless it's given. */
  hosts?:
    | readonly {
        /** The host's id, as a user. */
        userId: string
      }[]
    | undefined
  /** How many minutes it lasts. 30 by default. */
  durationMinutes?: number | undefined
  /**
   * Its time zone, such as `Europe/London`. Unless it's given, it's the one of the first host's default schedule, or
   * `UTC` when they have none.
   */
  timeZone?: string | undefined
  /** What it's about, as text. */
  description?: string | null | undefined
  /** Where it is, as text. */
  location?: string | null | undefined
  /** What it uses, such as a room. One that's taken or closed then is refused. */
  resourceIds?: readonly string[] | undefined
  /** Uses those also when they're taken or closed. The answer's `overlaps` says what's in the way. */
  allowConflicts?: boolean | undefined
  /** The most people it takes. As many as one event can have, unless it's given. */
  capacity?: number | null | undefined
  /** Lets people wait for a place when it's full. They can't, unless it's given. */
  waitlist?: WaitlistInput | null | undefined
  /** When people can start to sign up. At once, unless it's given. */
  opensAt?: Time | null | undefined
  /** When people can't sign up any more. At the start, unless it's given. */
  closesAt?: Time | null | undefined
  /** Minutes before the start that sign-up closes. 0 by default. */
  minimumBookingNotice?: number | undefined
  /** Whether someone who signs up waits for a host to say yes. */
  requiresConfirmation?: boolean | undefined
  /** The minutes a host has to answer. Until the start, unless it's given. */
  confirmWithin?: number | null | undefined
  /** Minutes before the start until which whoever booked can move it. 0 by default. */
  minimumRescheduleNotice?: number | undefined
  /** Minutes before the start until which whoever booked can cancel it. 0 by default. */
  minimumCancellationNotice?: number | undefined
  /** Whether whoever booked can't move it. Its hosts and managers still can. */
  disableRescheduling?: boolean | undefined
  /** Whether whoever booked can't cancel it. Its hosts and managers still can. */
  disableCancelling?: boolean | undefined
  /** When its hosts and the people in it are reminded. */
  reminders?: readonly Reminder[] | undefined
  /** Whether anyone can see and book it, also without an account. */
  isPublic?: boolean | undefined
  /** Whether the people in it see each other's names. */
  showAttendees?: boolean | undefined
  /** Whether everyone who can see it sees its `location` before they book. */
  isLocationPublic?: boolean | undefined
  /** Whether the people in it don't get its hosts' email addresses. */
  hideHostEmail?: boolean | undefined
}

/** One event. */
export type EventRef = {
  /** The event's id. */
  eventId: string
}

/** One series. */
export type SeriesRef = {
  /** The series' id. */
  seriesId: string
}

/** What one date of a series uses instead of the series' own `resourceIds`. */
type DateResources = {
  /** The day of the date, such as `2027-03-02`. */
  date: string
  /** What it uses then. Empty for nothing. */
  resourceIds: readonly string[]
}

/** An event for people to sign up for. Whoever makes it hosts it, unless `hosts` names others. */
export type CreateEventInput<Data = { metadata?: Record<string, unknown> }, Time = When> = EventInput<Time> &
  Data & {
    /** Repeats it by an `RRULE`, such as `FREQ=WEEKLY;BYDAY=TU,TH;COUNT=16`. Each date is an event of its own. */
    recurrence?: string | undefined
    /**
     * Days without a date, such as holidays, as `2027-12-25` in its `timeZone`. A day that it wouldn't have anyway
     * changes nothing. One that it would have still counts towards a `COUNT`.
     */
    excludedDates?: readonly string[] | undefined
    /**
     * Other resources on some of its dates, such as another room on the day that the usual one is taken. They're saved
     * together with the series, and stay when the `resourceIds` of the series change.
     */
    resourcesByDate?: readonly DateResources[] | undefined
    /** Whether people sign up for all of its dates at once. By the date, unless it's given. */
    bookedAsWhole?: boolean | undefined
    /** Which organization it's for. Only for the app's own server code. */
    orgId?: string | null | undefined
  }

export type UpdateEventInput<Data = { metadata?: Record<string, unknown> }, Time = When> = EventRef & {
  /** Brings back a cancelled event. */
  status?: "scheduled" | undefined
  /** Why, for the people in it to read. */
  reason?: string | undefined
} & Partial<EventInput<Time> & Data>

export type UpdateSeriesInput<Data = { metadata?: Record<string, unknown> }, Time = When> = SeriesRef & {
  /** The id of the first date to change, with the later ones. Every date that's ahead, unless it's given. */
  fromEventId?: string | undefined
  /**
   * The same days with another end: a `COUNT`, an `UNTIL`, or neither. Leave it out to keep the end it has.
   *
   * A `COUNT` is from the series' `startTime`. A new `startTime` or `timeZone` in the same call starts the rule over at
   * the first date this reaches, and so does sending both of them as they are. A `COUNT` is then how many there are
   * from that date on, with the ones that are left out, cancelled or moved alone.
   *
   * It can't be sent for a series that was booked from an event type: end that one with `cancelSeries` and a
   * `fromEventId`.
   */
  recurrence?: string | undefined
  /**
   * Other resources on some of its dates, by their days once this change is made. A date that was moved alone goes by the
   * day of its `originalStartTime`. They stay when the `resourceIds` of the series change later.
   */
  resourcesByDate?: readonly DateResources[] | undefined
  /** Why, for the people in it to read. */
  reason?: string | undefined
  /**
   * The new start of the first date that moves: a moment, or local time such as `2027-01-12T18:00`, which is read in
   * the series' `timeZone`. The others move by as many days, to the same time of day.
   *
   * The first date that moves is the first `scheduled` one this reaches whose `startTime` is still its
   * `originalStartTime`. One that was moved alone stays where it is, also when it's the one in `fromEventId`. It isn't
   * the series' own `startTime`, which can have passed. A series that goes by the month or the year only changes its
   * time of day.
   */
  startTime?: Time | undefined
} & Partial<Omit<EventInput<Time>, "startTime"> & Data>

export type CancelEventInput = EventRef & {
  /** Why, for the people in it to read. */
  reason?: string | undefined
}

export type CancelSeriesInput = SeriesRef & {
  /** The id of the first date to cancel, with the later ones. Every date that's ahead, unless it's given. */
  fromEventId?: string | undefined
  /** Why, for the people in it to read. */
  reason?: string | undefined
}

type Invitation = {
  /** Members of the organization, or anyone with an address. */
  people: readonly (
    | {
        /** A member of the organization. When the event isn't in one, only the app's server can send this. */
        userId: string
        name?: undefined
        email?: undefined
      }
    | {
        userId?: undefined
        /** What people call them. */
        name?: string | undefined
        /** Their email address. */
        email: string
      }
  )[]
  /** What to say with it, for everyone in this call. */
  comment?: string | undefined
}

export type InviteInput = Invitation & EventRef

/** Each of them is asked for every date that's ahead, with one booking. */
export type InviteToSeriesInput = Invitation &
  SeriesRef & {
    /** The id of the first date to invite them to, with the later ones. Every date that's ahead, unless it's given. */
    fromEventId?: string | undefined
  }

export type ListSeriesAttendeesInput = PageInput &
  SeriesRef & {
    /** Only who has one of these. Unless it's given, who's `confirmed`, `offered`, `pending` or `invited`. */
    status?: OneOrMore<BookingStatus> | undefined
    /**
     * Only who gave one of these answers about its next date. `none`, on its own, finds whoever hasn't answered an
     * invitation, or the offer of a place from the waitlist. With a `status` of `invited`, it's only the invitations.
     */
    answer?: OneOrMore<Answer> | "none" | undefined
    /** Text in a name or an email address. */
    search?: string | undefined
  }

/**
 * Someone to add to a series, with what the app's form has of them. Without an account they need a name or an address.
 */
export type AddedPerson<Fields = { additionalFields?: unknown }> = (
  | {
      /** A member of the organization. When the series isn't in one, only the app's server can send this. */
      userId: string
      name?: undefined
      email?: undefined
    }
  | {
      userId?: undefined
      /** What people call them. */
      name?: string | null | undefined
      /** Their email address. */
      email?: string | null | undefined
    }
) & {
  /** Their time zone, such as `Europe/London`. */
  timeZone?: string | undefined
} & Partial<Fields>

export type AddSeriesAttendeesInput<Fields = { additionalFields?: Record<string, unknown> }> = SeriesRef & {
  /**
   * Who gets a place, in this order while there are seats. Someone without a `userId` needs a `name` or an `email`.
   */
  people: readonly AddedPerson<Fields>[]
}

export type ListAttendeesInput = PageInput & {
  /** The event's id. */
  eventId: string
  /** The booking's `key`, from `book` or from a link the app sent, for whoever has no account. */
  key?: string | undefined
  /**
   * Only who has one of these, for hosts and managers. Unless it's given, they get who's `confirmed`, `offered`,
   * `pending` or `invited`, and others get who's `confirmed`.
   */
  status?: OneOrMore<BookingStatus> | undefined
  /**
   * Only who gave one of these answers, for hosts and managers. `none`, on its own, finds whoever hasn't answered an
   * invitation, or the offer of a place from the waitlist. With a `status` of `invited`, it's only the invitations.
   */
  answer?: OneOrMore<Answer> | "none" | undefined
  /**
   * Only who came, or with `false` who didn't, for hosts and managers. `none` finds whoever nobody has marked.
   */
  attended?: boolean | "none" | undefined
  /** Text in a name, or in an address for hosts and managers. */
  search?: string | undefined
}

export type MarkAttendanceInput = EventRef & {
  /** The people to mark. */
  attendees: readonly {
    /** The id of the person's booking. */
    bookingId: string
    /** Whether they came. `null` takes a mark back. */
    attended: boolean | null
  }[]
}

type ListInput<Data extends MaybeSchema> = PageInput & {
  /** What's on from this moment. Now, unless it's given, and as far back as there is with a `direction` of `desc`. */
  from?: When | undefined
  /** What's on until this moment. */
  to?: When | undefined
  /** Text in the title or description. For bookings, it's text in a name or an email address. */
  search?: string | undefined
  /** Only what has these values in the app's own `metadata`, such as `{ "level": "beginner" }`. */
  metadata?: DataFilter<Data> | undefined
  /** Only what one of these people hosts. */
  hostId?: OneOrMore<string> | undefined
  /** Only what's booked from one of these event types. */
  eventTypeId?: OneOrMore<string> | undefined
  /** Only what's booked from an event type, or with `false` only what a host made. */
  hasEventType?: boolean | undefined
  /** Only these series, or only their dates and the bookings of those. */
  seriesId?: OneOrMore<string> | undefined
  /** Only what uses one of these, such as a room. */
  resourceId?: OneOrMore<string> | undefined
  /** With `true`, only what the caller hosts or attends. */
  mine?: boolean | undefined
  /** Only what changed after this moment. */
  updatedAfter?: When | undefined
  /**
   * Whose to look through. Without it, it's the organization of the series, event, event type or resource that's named,
   * and otherwise the caller's.
   */
  orgId?: string | undefined
  /** What they're sorted by. It's always the start, so it can be left out. */
  sort?: "startTime" | undefined
  /** `asc` for the soonest first, as it is unless it's given, or `desc` for the latest first. */
  direction?: "asc" | "desc" | undefined
}

export type ListEventsInput<Data extends MaybeSchema = MaybeSchema> = ListInput<Data> & {
  /** Only what has one of these. `scheduled`, unless it's given. */
  status?: OneOrMore<EventStatus> | undefined
}

export type ListSeriesInput<Data extends MaybeSchema = MaybeSchema> = ListEventsInput<Data>

export type ListBookingsInput<
  Data extends MaybeSchema = MaybeSchema,
  Fields extends MaybeSchema = MaybeSchema
> = ListInput<Data> & {
  /** Only the bookings of this event. */
  eventId?: string | undefined
  /** Only bookings that have one of these on any of their dates. All of them, unless it's given. */
  status?: OneOrMore<BookingStatus> | undefined
  /**
   * Only bookings with one of these answers. `none`, on its own, finds the ones without an answer: invitations, and
   * places offered from the waitlist, also when those were cancelled since. With a `status` of `invited`, it's only the
   * invitations that still wait for an answer.
   */
  answer?: OneOrMore<Answer> | "none" | undefined
  /** Only bookings with these values in their `additionalFields`, as with `metadata`. */
  additionalFields?: DataFilter<Fields> | undefined
}

/** Something only one event can use at a time. Without a schedule, it's always open. */
export type CreateResourceInput = {
  /** The hours of the location it's at. */
  scheduleId?: string | null | undefined
  /** Which organization it's in. The caller's own, unless it's given. */
  orgId?: string | null | undefined
}

/** Gives it other hours, or none. What's booked stays. */
export type UpdateResourceInput = { resourceId: string; scheduleId: string | null }
