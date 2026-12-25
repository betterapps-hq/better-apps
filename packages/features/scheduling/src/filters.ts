// What someone can see, and what a list asks for, as conditions for the database.
import type { Where } from "better-apps"
import type { OneOrMore } from "./data.js"
import type { BookingFilter, Seen } from "./options.js"
import type { Answer } from "./records.js"
import { attendeeModel, eventModel, eventTypeHostModel, seriesHostModel } from "./schema.js"

/** What the rows are that a condition is for. A place is a row of whoever booked. */
export type FilteredRows = "eventType" | "event" | "series" | "place"

type Scalar = string | number | boolean

export const asList = <Value>(value: OneOrMore<Value>): readonly Value[] =>
  Array.isArray(value) ? (value as readonly Value[]) : [value as Value]

/** An event that one of these people hosts. */
export const hostedBy = (userIds: readonly string[], where: readonly Where[] = []): Where => ({
  from: attendeeModel,
  field: "eventId",
  matches: [
    { field: "userId", operator: "in", value: userIds },
    { field: "role", value: "host" },
    { field: "status", value: "confirmed" },
    ...where
  ]
})

/** A series that one of these people gets the new dates of. */
export const seriesHostedBy = (userIds: readonly string[]): Where => ({
  from: seriesHostModel,
  field: "seriesId",
  matches: [{ field: "userId", operator: "in", value: userIds }]
})

/** A series with a date that matches. */
export const withDate = (...matches: Where[]): Where => ({ from: eventModel, field: "seriesId", matches })

/** What someone answered, or that they haven't. */
export const whereAnswer = (answer: "none" | readonly Answer[]): Where =>
  answer === "none" ? { field: "answer", value: null } : { field: "answer", operator: "in", value: answer }

/** The same condition on a place, about its event. */
export const ofEvent = (...matches: Where[]): Where => ({ field: "eventId", matches })

const inJson = (field: string, values: Readonly<Record<string, OneOrMore<Scalar> | undefined>>, name: string) =>
  Object.entries(values).map(([path, value]): Where => {
    if (value === undefined) {
      throw new Error(`A filter's \`${name}.${path}\` is undefined, which could mean everything. Leave it out.`)
    }
    return { field, path, operator: "in", value: asList(value) }
  })

const conditions: {
  [Name in keyof Required<BookingFilter>]: (
    value: NonNullable<BookingFilter[Name]>,
    rows: FilteredRows
  ) => readonly Where[]
} = {
  hostId: (value, rows) => {
    const ids = asList(value)
    if (rows === "eventType") {
      return [
        { from: eventTypeHostModel, field: "eventTypeId", matches: [{ field: "userId", operator: "in", value: ids }] }
      ]
    }
    if (rows === "series") {
      return [seriesHostedBy(ids)]
    }
    return [rows === "event" ? hostedBy(ids) : ofEvent(hostedBy(ids))]
  },
  eventTypeId: (value, rows) => [
    { field: rows === "eventType" ? "id" : "eventTypeId", operator: "in", value: asList(value) }
  ],
  seriesId: (value, rows) => {
    const where: Where = { field: rows === "series" ? "id" : "seriesId", operator: "in", value: asList(value) }
    return [rows === "place" ? ofEvent(where) : where]
  },
  data: (value, rows) => {
    const where = inJson("data", value, "data")
    return rows === "place" && where.length > 0 ? [ofEvent(...where)] : where
  },
  additionalFields: (value, rows) => {
    const where = inJson("additionalFields", value, "additionalFields")
    if (where.length === 0) {
      return []
    }
    const ofBooking: Where = { field: "bookingId", matches: where }
    const inEvent: Where = { from: attendeeModel, field: "eventId", matches: [ofBooking] }
    switch (rows) {
      case "place":
        return [ofBooking]
      case "series":
        return [withDate(inEvent)]
      default:
        return [inEvent]
    }
  }
}

const isEmptyList = (value: unknown) => Array.isArray(value) && value.length === 0

/** A filter's conditions, or `null` when nothing can match it, since it has an empty list. */
export function whereOf(filter: BookingFilter, rows: FilteredRows): Where[] | null {
  const where: Where[] = []
  for (const [name, value] of Object.entries(filter)) {
    const isForEvents = name === "additionalFields" || name === "seriesId"
    if (!Object.hasOwn(conditions, name) || (rows === "eventType" && isForEvents)) {
      throw new Error(`A filter can't have \`${name}\`.`)
    }
    if (value === undefined) {
      throw new Error(`A filter's \`${name}\` is undefined, which could mean everything. Leave it out.`)
    }
    if (isEmptyList(value) || (typeof value === "object" && Object.values(value).some(isEmptyList))) {
      return null
    }
    where.push(...conditions[name as keyof typeof conditions](value as never, rows))
  }
  return where
}

/** What a rule lets someone see, as the ways a row can match. None of them matches when it's nothing. */
export function waysOf(seen: Seen<BookingFilter>, rows: FilteredRows): Where[][] {
  if (typeof seen === "boolean") {
    return seen ? [[]] : []
  }
  return asList(seen).flatMap((filter) => {
    const where = whereOf(filter, rows)
    return where ? [where] : []
  })
}
