// The rules that every database has to keep, since the feature relies on them when two people do something at once.
import { describe, expect, it } from "vite-plus/test"
import { at, guest, openForBooking, setup, stopTheClock, visitor } from "../test/app.js"
import { attendeeModel, bookingModel, type AttendeeRow, type BookingRow } from "./schema.js"

stopTheClock()

async function booked() {
  const test = setup()
  const { id: eventTypeId } = await openForBooking(test)
  await test.api.book({ eventTypeId, startTime: at("2027-01-05T10:00"), ...visitor }, guest)
  const [host, booking] = await Promise.all([
    test.db.findOne<AttendeeRow>({ model: attendeeModel, where: [{ field: "role", value: "host" }] }),
    test.db.findOne<BookingRow>({ model: bookingModel, where: [] })
  ])
  return { test, host: host!, booking: booking! }
}

describe("what can be there once", () => {
  it("is one number for each person, and any number of rows without one", async () => {
    const { test, host } = await booked()
    expect(host.busyNumber).toEqual(expect.any(Number))
    const add = async (id: string, busyNumber: number | null, userId = host.userId) =>
      test.db.create({ model: attendeeModel, data: { ...host, id, userId, busyNumber } })
    for (const id of ["one", "two", "three"]) {
      await add(id, null)
    }
    await add("next", 5000)
    await add("other", 5000, "theo")
    await expect(add("again", 5000)).rejects.toThrow("Failed query: insert into")
    expect((await test.rows(attendeeModel)).map(({ id }) => id)).not.toContain("again")
  })

  it("is one booking for each retry key, and any number without one", async () => {
    const { test, booking } = await booked()
    const add = async (id: string, idempotencyKey: string | null) =>
      test.db.create({ model: bookingModel, data: { ...booking, id, key: `key-${id}`, idempotencyKey } })
    await add("one", null)
    await add("two", null)
    await add("three", "try-1")
    await expect(add("four", "try-1")).rejects.toThrow("Failed query: insert into")
    expect(await test.rows(bookingModel)).toHaveLength(4)
  })
})
