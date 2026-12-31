import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import {
  scheduleModel,
  eventTypeModel,
  eventTypeHostModel,
  seriesModel,
  seriesHostModel,
  eventModel,
  resourceModel,
  eventTypeResourceModel,
  seriesResourceModel,
  eventResourceModel,
  bookingModel,
  attendeeModel,
  logModel,
  type ScheduleRow,
  type ResourceRow,
  type EventTypeRow,
  type EventTypeHostRow,
  type SeriesRow,
  type SeriesHostRow,
  type EventRow,
  type BookingRow,
  type AttendeeRow,
  type LogRow,
  type EventSettings
} from "../src/schema.js"

export function seedScheduling(random: SeedContext, orgId: string, users: readonly string[], dates: number) {
  const timeZone = "UTC",
    createdAt = new Date(Date.UTC(2024, 11, 1)),
    createdBy = random.pick(users)
  const scheduleId = random.id(),
    resourceId = random.id(),
    eventTypeId = random.id(),
    seriesId = random.id()
  const title = "Weekly review",
    common = { createdAt, updatedAt: createdAt }
  const schedules: ScheduleRow[] = [
    {
      id: scheduleId,
      orgId,
      userId: null,
      name: "Office hours",
      timeZone,
      hours: { MO: [["09:00", "17:00"]] },
      overrides: [],
      maxPerDay: null,
      defaultKey: null,
      createdAt
    }
  ]
  const resources: ResourceRow[] = [{ id: resourceId, orgId, scheduleId, lastNumber: 0 }]
  const settings = {
    capacity: 6,
    requiresConfirmation: false,
    confirmWithin: null,
    minimumRescheduleNotice: 0,
    minimumCancellationNotice: 0,
    disableRescheduling: false,
    disableCancelling: false,
    reminders: [],
    hideHostEmail: false,
    showAttendees: true,
    isLocationPublic: false,
    minimumBookingNotice: 0,
    opensAt: null,
    closesAt: null,
    isPublic: false,
    location: null,
    intervalMinutes: null,
    bufferBefore: 0,
    bufferAfter: 0,
    availableDaysInFuture: 60,
    maxPerDay: null,
    hours: null
  }
  const eventSettings: EventSettings = { ...settings, waitlist: null }
  const types: EventTypeRow[] = [
    {
      id: eventTypeId,
      orgId,
      title,
      scheduleId,
      settings: {
        ...settings,
        description: null,
        availabilityMethod: "collective",
        durationMinutes: 30,
        recurrence: null,
        maxOccurrences: 1,
        isPaused: false
      },
      metadata: null,
      createdBy,
      archivedAt: null,
      lastNumber: 0,
      ...common
    }
  ]
  const hosts: EventTypeHostRow[] = [
    {
      id: random.id(),
      eventTypeId,
      userId: createdBy,
      scheduleId: null,
      isFixed: true,
      group: null,
      lastTurnAt: null,
      createdAt
    }
  ]
  const firstStartTime = new Date(Date.UTC(2025, 0, 6, 10))
  const start = (index: number) => new Date(firstStartTime.getTime() + index * 7 * 86400000)
  const lastStartTime = start(dates - 1)
  const series: SeriesRow[] = [
    {
      id: seriesId,
      orgId,
      eventTypeId,
      status: "scheduled",
      title,
      description: null,
      startTime: firstStartTime.toISOString().slice(0, 16),
      timeZone,
      recurrence: "FREQ=WEEKLY;COUNT=" + dates,
      excludedDates: null,
      plannedUntil: lastStartTime.toISOString().slice(0, 10),
      bookedAsWhole: false,
      settings: { ...eventSettings, durationMinutes: 30 },
      metadata: null,
      createdBy,
      firstStartTime,
      lastStartTime,
      nextDueAt: null,
      lastNumber: 0,
      ...common
    }
  ]
  const seriesHosts: SeriesHostRow[] = [{ id: random.id(), seriesId, userId: createdBy, createdAt }]
  const events: EventRow[] = [],
    bookings: BookingRow[] = [],
    attendees: AttendeeRow[] = [],
    logs: LogRow[] = []
  const pending = { waitNumber: null, requestId: null, answerBy: null, reason: null, endedBy: null, endedById: null }
  const guests = users.filter((id) => id !== createdBy)
  for (let i = 0; i < dates; i++) {
    const eventId = random.id(),
      startTime = start(i),
      endTime = new Date(startTime.getTime() + 1800000)
    const participants = [createdBy, ...random.sample(guests, 6)]
    const lastNumber = participants.length - 1
    events.push({
      id: eventId,
      orgId,
      eventTypeId,
      seriesId,
      position: i + 1,
      originalStartTime: startTime,
      status: "scheduled",
      title,
      description: null,
      startTime,
      endTime,
      timeZone,
      settings: eventSettings,
      metadata: null,
      createdBy,
      reason: null,
      endedBy: null,
      endedById: null,
      changedAlone: [],
      nextDueAt: null,
      lastNumber,
      ...common
    })
    for (const [index, userId] of participants.entries()) {
      const bookingId = index === 0 ? null : random.id()
      if (bookingId) {
        bookings.push({
          id: bookingId,
          key: random.id(),
          idempotencyKey: null,
          userId,
          name: null,
          email: null,
          timeZone,
          isInvited: false,
          additionalFields: null,
          seriesId: null,
          status: null,
          ...pending,
          lastNumber: 0,
          ...common
        })
        logs.push({
          id: random.id(),
          eventTypeId: null,
          eventId,
          seriesId: null,
          bookingId,
          logKey: `event:${eventId}:${index}`,
          changedBy: "attendee",
          userId,
          type: "booked",
          details: null,
          createdAt
        })
      }
      attendees.push({
        id: random.id(),
        eventId,
        bookingId,
        orgId,
        startTime,
        eventTypeId,
        role: index === 0 ? "host" : "attendee",
        status: "confirmed",
        userId,
        email: null,
        answer: null,
        comment: null,
        proposedStartTime: null,
        proposedEndTime: null,
        answeredAt: null,
        attended: null,
        busyFrom: startTime,
        busyTo: endTime,
        busyNumber: i + 1,
        ...pending,
        ...common
      })
    }
  }
  return {
    [scheduleModel]: schedules,
    [resourceModel]: resources,
    [eventTypeModel]: types,
    [eventTypeHostModel]: hosts,
    [eventTypeResourceModel]: [{ id: random.id(), eventTypeId, resourceId }],
    [seriesModel]: series,
    [seriesHostModel]: seriesHosts,
    [seriesResourceModel]: [{ id: random.id(), seriesId, resourceId }],
    [eventModel]: events,
    [eventResourceModel]: events.map((event) => ({ id: random.id(), eventId: event.id, resourceId })),
    [bookingModel]: bookings,
    [attendeeModel]: attendees,
    [logModel]: logs
  }
}
