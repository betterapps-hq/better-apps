// What someone gets who asks for something they can't see. Nobody learns whether it's there, and whoever isn't signed in
// hears that signing in could help. Every address that names something is in here.
import { describe, expect, it } from "vite-plus/test"
import { at, guest, openForBooking, refusal, setup, stopTheClock, visit, weekdays } from "../test/app.js"
import { schedulingHttp } from "./http.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const vic = { name: "Vic", email: "vic@client.test" }
const people = [vic]

type Calls = typeof schedulingHttp
type Names<Id extends string> = {
  [Name in keyof Calls]: Calls[Name]["path"] extends `${string}/:${Id}${string}` ? Name : never
}[keyof Calls]
type Named = "eventTypeId" | "eventId" | "seriesId" | "scheduleId"
/** The calls whose address names something. Those about a booking go by its key, so they aren't among them. */
type OpensSomething = Exclude<Names<Named>, Names<"bookingId">>

/** What each of them names, and what else it needs. */
const calls: Record<OpensSomething, readonly [Named, object?]> = {
  getEventType: ["eventTypeId"],
  updateEventType: ["eventTypeId", { title: "Mine" }],
  getEvent: ["eventId"],
  updateEvent: ["eventId", { title: "Mine" }],
  cancelEvent: ["eventId"],
  invite: ["eventId", { people }],
  listAttendees: ["eventId"],
  markAttendance: ["eventId", { attendees: [{ bookingId: "any", attended: true }] }],
  getSeries: ["seriesId"],
  updateSeries: ["seriesId", { title: "Mine" }],
  cancelSeries: ["seriesId"],
  inviteToSeries: ["seriesId", { people }],
  listSeriesAttendees: ["seriesId"],
  addSeriesAttendees: ["seriesId", { people }],
  getSchedule: ["scheduleId"],
  updateSchedule: ["scheduleId", { name: "Mine" }],
  deleteSchedule: ["scheduleId"]
}

/** Calls that say what they're about in what they send. */
const others: { name: string; id: Named; more?: object | undefined }[] = [
  { name: "book", id: "eventTypeId", more: { ...vic, startTime: ten } },
  { name: "book", id: "eventId", more: vic },
  { name: "book", id: "seriesId", more: vic },
  { name: "getAvailability", id: "eventTypeId", more: { from: at("2027-01-05T00:00"), to: at("2027-01-06T00:00") } }
]

const all: typeof others = [...Object.entries(calls).map(([name, [id, more]]) => ({ name, id, more })), ...others]

/** Things of Maya's that only she and the studio's admins can see. */
async function openHidden() {
  const test = setup()
  const maya = test.as("maya")
  const { id: eventTypeId } = await openForBooking(test, { isPublic: false })
  const settings = { startTime: ten, durationMinutes: 60, isPublic: false }
  const { event } = await test.api.createEvent({ title: "Staff", ...settings }, maya)
  const series = await test.api.createEvent(
    { title: "Rehearsal", recurrence: "FREQ=WEEKLY;COUNT=2", ...settings },
    maya
  )
  const { schedule } = await test.api.createSchedule(
    { name: "Summer", timeZone: "Europe/London", hours: weekdays, isDefault: false },
    maya
  )
  const ids: Record<Named, string> = {
    eventTypeId,
    eventId: event.id,
    seriesId: series.seriesId!,
    scheduleId: schedule.id
  }
  type Call = (input: object, options: object) => Promise<unknown>
  const api = test.api as unknown as Record<string, Call>
  const ask = async (name: string, input: object, options: object) =>
    api[name]!(input, options).catch((error: unknown) => error)
  return { test, ids, ask, maya }
}

describe.each(all)("$name, by its $id", ({ name, id, more }) => {
  it("asks someone who isn't signed in to do that, and says no more than that to anyone", async () => {
    const { test, ids, ask, maya } = await openHidden()
    const [hidden, missing] = [ids[id], "missing"].map((value) => ({ ...more, [id]: value }))
    const answersTo = async (options: object) => [await ask(name, hidden!, options), await ask(name, missing!, options)]

    const [first, second] = await answersTo(guest)
    expect(first).toMatchObject({ code: "UNAUTHENTICATED", status: 401 })
    expect(second).toEqual(first)

    // Gus is of another organization, and "anon" has an account without saying who they are.
    for (const userId of ["gus", "anon"]) {
      const [there, gone] = await answersTo(test.as(userId))
      expect(there).toMatchObject({ code: "NOT_FOUND", status: 404 })
      expect(gone).toEqual(there)
    }
    // The app's own server isn't anyone who could sign in.
    expect(await ask(name, missing!, {})).toMatchObject({ code: "NOT_FOUND" })
    // What everyone was refused is there, for whoever can see it.
    expect(await ask(name, hidden!, maya)).not.toMatchObject({
      code: expect.stringMatching(/UNAUTH|NOT_FOUND/) as string
    })
  })
})

describe("someone who isn't signed in", () => {
  it("sees what's public, and what they have a link to", async () => {
    const { test, ids, maya } = await openHidden()
    const { eventTypeId, eventId, seriesId } = ids
    const link = (subjectType: string, subjectId: string) => ({ request: visit([{ subjectType, subjectId }]) })
    const opened = await Promise.all([
      test.api.getEventType({ eventTypeId }, link("scheduling.eventType", eventTypeId)),
      test.api.getEvent({ eventId }, link("scheduling.event", eventId)),
      test.api.getSeries({ seriesId }, link("scheduling.series", seriesId))
    ])
    expect(opened.map(({ viewer }) => viewer.canBook)).toEqual([false, false, false])
    await test.api.updateEvent({ eventId, isPublic: true }, maya)
    expect((await test.api.getEvent({ eventId }, guest)).viewer.canBook).toBe(true)
    // They can see it, so what stops them is that it's for its hosts.
    expect(await refusal(test.api.cancelEvent({ eventId }, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.cancelEvent({ eventId }, test.as("gus")))).toBe("FORBIDDEN")
  })

  it("doesn't see anyone's hours, whatever the app's rule says", async () => {
    const test = setup({ canViewSchedules: () => true })
    const { schedule } = await test.api.createSchedule(
      { name: "Summer", timeZone: "Europe/London", hours: weekdays, isDefault: false },
      test.as("maya")
    )
    const about = { scheduleId: schedule.id }
    expect(await test.api.getSchedule(about, test.as("theo"))).toMatchObject({ canManage: false })
    expect(await refusal(test.api.updateSchedule({ ...about, name: "Mine" }, test.as("theo")))).toBe("FORBIDDEN")
    expect(await refusal(test.api.getSchedule(about, guest))).toBe("UNAUTHENTICATED")
    expect(await refusal(test.api.updateSchedule({ ...about, name: "Mine" }, guest))).toBe("UNAUTHENTICATED")
  })

  it("isn't told to sign in for a booking, which takes its key", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { booking } = await test.api.book({ eventTypeId, startTime: ten, ...vic }, guest)
    for (const input of [
      { bookingId: booking.id },
      { bookingId: booking.id, key: "wrong" },
      { bookingId: "missing" }
    ]) {
      expect(await refusal(test.api.getBooking(input, guest))).toBe("NOT_FOUND")
      expect(await refusal(test.api.cancelBooking(input, guest))).toBe("NOT_FOUND")
    }
  })
})
