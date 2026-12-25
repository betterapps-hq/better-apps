// A host changes a class while someone is joining it. The change is made before each read of the call in turn, up to the
// moment it's saved, so there's no moment left where it could slip through.
import { describe, expect, it } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  colleagues,
  everyDay,
  giveHours,
  hostedBy,
  openTeam,
  setup,
  stopTheClock,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const weekly = { recurrence: "FREQ=WEEKLY", maxOccurrences: 4 }
const hostsOf = ({ hosts }: { hosts: readonly { userId: string }[] }) => hosts.map(({ userId }) => userId)
/** Someone who's booked at the front desk. */
const forPerson = (name: string) => ({ person: { name, email: `${name.toLowerCase()}@client.test` } })

/** Someone's class at ten that Ann hosts in hall A, with seats left, and a change that lands before one of the reads. */
async function openClass(moment: number, settings: object = {}) {
  let read = 0
  let change: (() => Promise<unknown>) | null = null
  const onQuery = async (method: string) => {
    if (method === "batch") {
      // Once it's saved, they were in the class before it changed, and go along with it.
      change = null
    }
    read += Number(change !== null)
    if (change && read === moment) {
      const run = change
      change = null
      await run()
    }
  }
  const test = setup(adminSeesAll, { people: colleagues, onQuery }) as TestApp
  const { api } = test
  const ada = test.as("ada")
  await giveHours(test, ["ann", "ben", "cat"], everyDay(["08:00", "20:00"]))
  const addHall = async () => (await api.createResource({ orgId: "acme" })).resource.id
  const [hallA, hallB] = [await addHall(), await addHall()]
  const eventTypeId = await openTeam(test, hostedBy("ann", "ben"), { capacity: 5, ...settings })
  const { events } = await api.book(
    { eventTypeId, startTime: ten, hostId: "ann", resourceIds: [hallA], ...forPerson("Kim") },
    ada
  )
  const eventId = events[0]!.id
  return {
    test,
    api,
    ada,
    hallA,
    hallB,
    eventTypeId,
    eventId,
    /** The first date of a booking, as it is now. */
    dateOf: async (bookingId: string) => (await api.getBooking({ bookingId }, ada)).events[0]!,
    /** Does something while the class changes. `isMade` says whether the change was made before it was done. */
    during: async <Result>(changed: () => Promise<unknown>, call: () => Promise<Result>) => {
      let isMade = false
      change = async () => {
        await changed()
        isMade = true
      }
      const result = await call()
      change = null
      return { result, isMade }
    }
  }
}

type Club = Awaited<ReturnType<typeof openClass>>

/** Tries something with the change at each moment, until there are none left before it's saved. */
async function atEachMoment(scene: (club: Club) => Promise<{ isMade: boolean }>, settings: object = {}) {
  let moment = 1
  for (let isMade = true; isMade; moment += 1) {
    const club = await openClass(moment, settings)
    ;({ isMade } = await scene(club))
    expect(club.test.errors).toEqual([])
    checkEverything(club.test)
  }
  // Fewer would mean that the change was never in between.
  expect(moment).toBeGreaterThan(8)
}

describe("a class that changes while someone joins it", () => {
  const toHallB = ({ api, ada, eventId, hallB }: Club) => api.updateEvent({ eventId, resourceIds: [hallB] }, ada)
  const toCat = ({ api, ada, eventId }: Club) => api.updateEvent({ eventId, hosts: hostedBy("cat") }, ada)

  it.each([1, 2])("never puts them in another hall than they asked for, for %i dates", async (recurrenceCount) => {
    await atEachMoment(async (club) => {
      const { api, ada, eventTypeId, hallA, during, dateOf } = club
      const { result, isMade } = await during(
        () => toHallB(club),
        () => api.book({ eventTypeId, startTime: ten, resourceIds: [hallA], recurrenceCount, ...forPerson("Lee") }, ada)
      )
      const event = await dateOf(result.booking.id)
      expect(event.resourceIds).toEqual([hallA])
      expect(event.id === club.eventId).toBe(!isMade)
      return { isMade }
    }, weekly)
  })

  it.each([1, 2])("never puts them with another host than they asked for, for %i dates", async (recurrenceCount) => {
    await atEachMoment(async (club) => {
      const { api, ada, eventTypeId, during, dateOf } = club
      const { result, isMade } = await during(
        () => toCat(club),
        () => api.book({ eventTypeId, startTime: ten, hostId: "ann", recurrenceCount, ...forPerson("Lee") }, ada)
      )
      const event = await dateOf(result.booking.id)
      expect(event.id === club.eventId).toBe(!isMade)
      expect(hostsOf(event)).toEqual(["ann"])
      return { isMade }
    }, weekly)
  })

  it("never moves a booking to another host's class", async () => {
    await atEachMoment(async (club) => {
      const { api, ada, eventTypeId, during, dateOf } = club
      const nine = at("2027-01-05T09:00")
      const { booking, events } = await api.book(
        { eventTypeId, startTime: nine, hostId: "ann", ...forPerson("Lee") },
        ada
      )
      const move = { bookingId: booking.id, eventId: events[0]!.id, startTime: ten }
      const { isMade } = await during(
        () => toCat(club),
        () => api.rescheduleBooking(move, ada)
      )
      const event = await dateOf(booking.id)
      const isThere = event.id === club.eventId
      // When it changed first, Ann is free at that time, and has them alone.
      expect({ isThere, hosts: hostsOf(event) }).toEqual({ isThere: !isMade, hosts: ["ann"] })
      expect(event.startTime).toEqual(ten)
      return { isMade }
    })
  })
})
