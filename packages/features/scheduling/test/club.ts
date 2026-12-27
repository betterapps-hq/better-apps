// A fencing club with two halls, for tests of rooms and anything else that only one event can use at a time.
import type { CreateEventInput } from "../src/callInputs.js"
import { at, everyDay, giveHours, setup, type TestApp } from "./app.js"

/** A fencing club that's open from eight to ten, with two halls. Maya and Theo teach there. */
export async function openClub(test: TestApp = setup() as TestApp) {
  const { api } = test
  await giveHours(test, ["maya", "theo"], everyDay(["09:00", "17:00"]))
  const openLocation = async (input: object = {}) =>
    (
      await api.createSchedule({
        userId: null,
        name: "North Club",
        timeZone: "Europe/London",
        hours: everyDay(["08:00", "22:00"]),
        orgId: "acme",
        ...input
      })
    ).schedule.id
  const scheduleId = await openLocation()
  const addHall = async (input: object = {}) =>
    (await api.createResource({ scheduleId, orgId: "acme", ...input })).resource.id
  const [hallA, hallB] = [await addHall(), await addHall()]
  const maya = test.as("maya")
  const theo = test.as("theo")
  return {
    test,
    api,
    maya,
    theo,
    ada: test.as("ada"),
    scheduleId,
    openLocation,
    addHall,
    hallA,
    hallB,
    /** Puts an event of an hour on someone's calendar. */
    make: async (time: string, resourceIds: string[], more: Partial<CreateEventInput> = {}, as: object = maya) =>
      api.createEvent(
        { title: "Epee", startTime: at(time), durationMinutes: 60, resourceIds, ...more } as CreateEventInput<unknown>,
        as
      ),
    /** Which resources an event uses. */
    uses: async (eventId: string) => (await api.getEvent({ eventId })).event.resourceIds,
    /** When some resources are free on a day, as text such as `08:00-10:00`. */
    free: async (resourceIds: string[], day = "2027-01-05", more: object = {}) => {
      const from = at(`${day}T00:00`)
      const asked = { resourceIds, from, to: new Date(from.getTime() + 24 * 3_600_000), ...more }
      const { slots } = await api.getAvailability(asked)
      const text = (time: Date) => time.toISOString().slice(11, 16)
      return slots.map(({ startTime, endTime }) => `${text(startTime)}-${text(endTime)}`)
    }
  }
}

type Issue = { message: string; path: string[]; reason?: string }

/** Why a call was refused: its code, its message, what it's about, and whether a resource is taken or closed. */
export const whyNot = async (call: Promise<unknown>) =>
  call.then(
    () => null,
    ({ code, message, issues }: { code: string; message: string; issues?: Issue[] }) => ({
      code,
      message,
      paths: issues?.map(({ path }) => path),
      reasons: issues?.map(({ reason }) => reason)
    })
  )
