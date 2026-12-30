import { describe, expect, it } from "vite-plus/test"
import { z } from "zod"
import { at, guest, openForBooking, refusal, setup, stopTheClock, visit, visitor } from "../test/app.js"
import { SchedulingError } from "./errors.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")
const evening = at("2027-01-05T19:00")

describe("book", () => {
  it("takes the longest email address there is, on every database", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const email = `${"a".repeat(64)}@${"b".repeat(61)}.${"c".repeat(61)}.${"d".repeat(60)}.test`
    expect(email).toHaveLength(254)
    const { booking } = await test.api.book({ eventTypeId, startTime: ten, ...visitor, email }, guest)
    expect(booking.email).toBe(email)
    const longer = { eventTypeId, startTime: eleven, ...visitor, email: email.replace("test", "tests") }
    expect(await refusal(test.api.book(longer, guest))).toBe("INVALID_INPUT")
  })

  it("books an open slot for a visitor, and answers with the key to it", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { location: "Room 2", description: "Say hello." })
    const { booking, events, key, overlaps } = await test.api.book(
      { eventTypeId, startTime: ten, timeZone: "America/New_York", ...visitor },
      guest
    )
    expect(booking).toMatchObject({
      status: "confirmed",
      orgId: "acme",
      userId: null,
      name: "Vic Visitor",
      email: "vic@client.test",
      timeZone: "America/New_York",
      additionalFields: null
    })
    expect(events).toMatchObject([
      {
        title: "Intro call",
        description: "Say hello.",
        location: "Room 2",
        startTime: ten,
        endTime: at("2027-01-05T10:30"),
        timeZone: "Europe/London",
        status: "confirmed",
        sequence: 1,
        hosts: [{ userId: "maya", name: "Maya Chen", email: "maya@acme.test", timeZone: "Europe/London" }],
        canReschedule: true,
        canCancel: true
      }
    ])
    expect(overlaps).toEqual([])
    expect((await test.api.getBooking({ bookingId: booking.id, key: key ?? "" }, guest)).booking).toEqual(booking)
  })

  it("refuses a time that's been taken, and one that isn't a slot", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const book = async (startTime: Date) => refusal(test.api.book({ eventTypeId, startTime, ...visitor }, guest))
    expect(await book(ten)).toBe("TAKEN")
    expect(await book(at("2027-01-05T10:15"))).toBe("TAKEN")
    expect(await book(at("2027-01-09T10:00"))).toBe("TAKEN")
    expect(await book(at("2027-01-04T08:30"))).toBe("CLOSED")
    expect(await book(at("2027-06-01T10:00"))).toBe("CLOSED")
  })

  it("takes a signed-in person's name, address and time zone from their account", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    await openForBooking(test, {}, { hostId: "sam", timeZone: "Asia/Tokyo" })
    const { booking } = await test.api.book({ eventTypeId, startTime: ten }, test.as("sam"))
    expect(booking).toMatchObject({
      userId: "sam",
      name: "Sam Reyes",
      email: "sam@client.test",
      timeZone: "Asia/Tokyo"
    })
    const typed = await test.api.book(
      { eventTypeId, startTime: eleven, name: "Sam R.", email: "Sam@Work.test", timeZone: "Europe/Paris" },
      test.as("sam")
    )
    expect(typed.booking).toMatchObject({
      userId: "sam",
      name: "Sam R.",
      email: "sam@work.test",
      timeZone: "Europe/Paris"
    })
  })

  it("takes an address with spaces around it and capitals in it, as people type them", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const typed = { name: " Vic Visitor ", email: " Vic@Client.test " }
    const { booking } = await test.api.book({ eventTypeId, startTime: at("2027-01-05T10:00"), ...typed }, guest)
    expect(booking).toMatchObject({ name: "Vic Visitor", email: "vic@client.test" })
  })

  it("asks a name and an address of someone without an account, and of an anonymous one", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten }, guest))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten, name: "Vic" }, guest))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten }, test.as("anon")))).toBe("INVALID_INPUT")
    const { booking } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, test.as("anon"))
    expect(booking).toMatchObject({ userId: "anon", name: "Vic Visitor" })
  })

  it("lets a host book for someone else, by name or by their account, and gives only the app the key", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const byName = await test.api.book({ eventTypeId, startTime: ten, person: { name: "Walk-in" } }, test.as("maya"))
    expect(byName).toMatchObject({ booking: { userId: null, name: "Walk-in", email: null }, key: null })
    const byAccount = await test.api.book(
      { eventTypeId, startTime: eleven, person: { userId: "priya" } },
      test.as("maya")
    )
    expect(byAccount.booking).toMatchObject({ userId: "priya", name: "Priya Shah" })
    const byApp = await test.api.book({ eventTypeId, startTime: at("2027-01-05T12:00"), person: { name: "Phone" } })
    expect(byApp.key).toEqual(expect.any(String))
    // Someone outside the organization, and a caller who doesn't host it.
    const book = async (person: { userId: string } | { name: string }, userId: string) =>
      refusal(test.api.book({ eventTypeId, startTime: at("2027-01-05T13:00"), person }, test.as(userId)))
    expect(await book({ userId: "sam" }, "maya")).toBe("INVALID_INPUT")
    expect(await book({ name: "Walk-in" }, "sam")).toBe("FORBIDDEN")
  })

  it("keeps accounts of strangers out of the bookings of someone who works alone", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, {}, { hostId: "hal" })
    const book = async (person: { userId: string } | { name: string }) =>
      test.api.book({ eventTypeId, startTime: ten, person }, test.as("hal"))
    expect(await refusal(book({ userId: "sam" }))).toBe("FORBIDDEN")
    expect((await book({ name: "Sam" })).booking.orgId).toBeNull()
  })

  it("lets a host book over a conflict and outside their hours, and says what's there", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const first = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const over = { eventTypeId, startTime: ten, person: { name: "VIP" }, allowConflicts: true } as const
    const { overlaps } = await test.api.book(over, test.as("maya"))
    expect(overlaps).toMatchObject([
      { userId: "maya", startTime: ten, eventId: first.events[0]!.id, title: "Intro call" }
    ])
    const late = await test.api.book({ ...over, startTime: evening }, test.as("maya"))
    expect(late).toMatchObject({ overlaps: [], events: [{ startTime: evening }] })
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten, allowConflicts: true }, test.as("sam")))).toBe(
      "FORBIDDEN"
    )
  })

  it("books once when it's sent twice with one key, and refuses the key for anything else", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor, idempotencyKey: crypto.randomUUID() }
    const first = await test.api.book(input, guest)
    const second = await test.api.book(input, guest)
    expect(second.booking).toEqual(first.booking)
    expect(second.key).toBe(first.key)
    expect(await refusal(test.api.book({ ...input, startTime: eleven }, guest))).toBe("CONFLICT")
    expect(await refusal(test.api.book({ ...input, name: "Someone else" }, guest))).toBe("CONFLICT")
    expect(await test.sent("booking.confirmed")).toHaveLength(1)
  })

  it("tells the app about a booking, with everyone to email", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    expect(await test.sent("booking.confirmed")).toMatchObject([
      {
        data: {
          booking: { name: "Vic Visitor", status: "confirmed" },
          events: [
            {
              startTime: "2027-01-05T10:00:00.000Z",
              status: "confirmed",
              previousStatus: null,
              hosts: [{ email: "maya@acme.test" }]
            }
          ],
          people: [{ name: "Vic Visitor", email: "vic@client.test", canCancel: true }]
        }
      }
    ])
  })

  it("checks what the app's form asked with the app's own schema", async () => {
    const test = setup({
      additionalFields: z.object({ goal: z.string().min(3), seats: z.number().default(1) }),
      limits: { additionalFieldsSize: 60 }
    })
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor }
    const { booking } = await test.api.book({ ...input, additionalFields: { goal: "Learn" } }, guest)
    expect(booking.additionalFields).toEqual({ goal: "Learn", seats: 1 })
    const next = { ...input, startTime: eleven }
    expect(await refusal(test.api.book({ ...next, additionalFields: { goal: "no" } }, guest))).toBe("INVALID_INPUT")
    expect(await refusal(test.api.book({ ...next, additionalFields: { goal: "x".repeat(60) } }, guest))).toBe(
      "INVALID_INPUT"
    )
  })

  it("refuses fields when the app has none", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor, additionalFields: { goal: "Learn" } }
    expect(await refusal(test.api.book(input as never, guest))).toBe("INVALID_INPUT")
  })

  it("asks the app who can book, and lets a link do it only when the app says so", async () => {
    const test = setup({
      canBook: ({ actor }) => actor?.roles.includes("desk") === true,
      canBookWhenShared: ({ share }) => share.metadata?.["canBook"] === true
    })
    const { id: eventTypeId } = await openForBooking(test, { isPublic: false })
    const input = { eventTypeId, startTime: ten, ...visitor }
    const link = (canBook: boolean) => ({
      request: visit([{ subjectType: "scheduling.eventType", subjectId: eventTypeId, canBook }])
    })
    expect(await refusal(test.api.book(input, { ...test.as("theo") }))).toBe("FORBIDDEN")
    expect(await refusal(test.api.book(input, { actor: null, request: new Request("https://app.test/") }))).toBe(
      "UNAUTHENTICATED"
    )
    expect(await refusal(test.api.book(input, link(false)))).toBe("UNAUTHENTICATED")
    expect((await test.api.book(input, link(true))).booking.status).toBe("confirmed")
    expect((await test.api.book({ eventTypeId, startTime: eleven }, test.as("priya"))).booking.userId).toBe("priya")
  })

  it("runs the app's hook, which can change what's booked or refuse it", async () => {
    const test = setup({
      hooks: {
        before: {
          book: ({ input, eventType }) => {
            if (input.email?.endsWith("@spam.test")) {
              throw new SchedulingError("FORBIDDEN", "Not you.")
            }
            if (input.name === "Broken") {
              throw new Error("Oops")
            }
            return { ...input, name: `${input.name} for ${eventType?.title}` }
          }
        }
      }
    })
    const { id: eventTypeId } = await openForBooking(test)
    const input = { eventTypeId, startTime: ten, ...visitor }
    expect(await refusal(test.api.book({ ...input, email: "a@spam.test" }, guest))).toBe("FORBIDDEN")
    expect(await refusal(test.api.book({ ...input, name: "Broken" }, guest))).toBe("REJECTED_BY_HOOK")
    expect((await test.api.book(input, guest)).booking.name).toBe("Vic Visitor for Intro call")
  })

  it("won't let a hook change what the call is about", async () => {
    const test = setup({ hooks: { before: { book: ({ input }) => Object.assign(input, { eventTypeId: "another" }) } } })
    const { id: eventTypeId } = await openForBooking(test)
    await expect(test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)).rejects.toThrow(
      "changed the `eventTypeId`"
    )
  })

  it("stops while an event type is paused or archived, and outside its sign-up time", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const update = async (fields: object) => test.api.updateEventType({ eventTypeId, ...fields }, test.as("maya"))
    const book = async () => refusal(test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest))
    await update({ isPaused: true })
    expect(await book()).toBe("CLOSED")
    await update({ isPaused: false, isArchived: true })
    expect(await book()).toBe("CLOSED")
    await update({ isArchived: false, opensAt: at("2027-01-04T12:00") })
    expect(await book()).toBe("CLOSED")
    await update({ opensAt: null, closesAt: at("2027-01-04T07:00") })
    expect(await book()).toBe("CLOSED")
    // Hosts aren't held to it.
    const byHost = { eventTypeId, startTime: ten, person: { name: "Phone" } }
    expect((await test.api.book(byHost, test.as("maya"))).booking.status).toBe("confirmed")
  })

  it("leaves a host out once they've left the organization", async () => {
    const people = [{ id: "leo", name: "Leo", orgId: "acme" as string | null }]
    const test = setup({}, { people })
    const { id: eventTypeId } = await openForBooking(test, {}, { hostId: "leo" })
    people[0]!.orgId = null
    expect(await refusal(test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest))).toBe("TAKEN")
  })
})
