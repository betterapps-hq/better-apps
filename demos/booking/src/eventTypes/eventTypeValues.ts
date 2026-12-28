import type { EventType } from "../lib/scheduling"
import { placeOf, placeSettings } from "../locations/roomChoice"
import { hostingOf, hostingSettings, type Hosting } from "./hosting"

/** What an event type's form holds. A list to pick from has text, so numbers are text here too. */
export function valuesOf(eventType: EventType | null, ownId: string) {
  return {
    title: eventType?.title ?? "",
    description: eventType?.description ?? "",
    durationMinutes: String(eventType?.durationMinutes ?? 30),
    place: placeOf(eventType),
    location: eventType?.location ?? "",
    isLocationPublic: eventType?.isLocationPublic ?? false,
    minimumBookingNotice: String(eventType?.minimumBookingNotice ?? 240),
    availableDaysInFuture: String(eventType?.availableDaysInFuture ?? 60),
    bufferAfter: String(eventType?.bufferAfter ?? 0),
    maxPerDay: String(eventType?.maxPerDay ?? 0),
    hosting: (eventType ? hostingOf(eventType) : { way: "one", userIds: [ownId] }) as Hosting,
    requiresConfirmation: eventType?.requiresConfirmation ?? false,
    canRepeat: Boolean(eventType?.recurrence),
    maxOccurrences: String(eventType?.recurrence ? eventType.maxOccurrences : 12),
    canAddFiles: eventType?.metadata.canAddFiles ?? false
  }
}

/** What scheduling keeps of it. */
export function settingsOf(values: ReturnType<typeof valuesOf>) {
  const { title, description, place, isLocationPublic, hosting, requiresConfirmation, canRepeat, canAddFiles } = values
  return {
    title,
    description: description || null,
    durationMinutes: Number(values.durationMinutes),
    ...placeSettings(place, values.location),
    isLocationPublic,
    ...hostingSettings(hosting),
    minimumBookingNotice: Number(values.minimumBookingNotice),
    availableDaysInFuture: Number(values.availableDaysInFuture),
    bufferAfter: Number(values.bufferAfter),
    maxPerDay: Number(values.maxPerDay) || null,
    requiresConfirmation,
    recurrence: canRepeat ? "FREQ=WEEKLY" : null,
    maxOccurrences: canRepeat ? Number(values.maxOccurrences) : 1,
    metadata: { canAddFiles }
  }
}

export type EventTypeSettings = ReturnType<typeof settingsOf>
