// What someone hears when others keep getting there first.
import { expect, it, vi } from "vite-plus/test"
import { at, guest, setup, stopTheClock } from "../test/app.js"
import { checkEverything } from "../test/check.js"

const time = vi.hoisted(() => ({ patience: Infinity }))
vi.mock("./patience.js", () => ({
  get patience() {
    return time.patience
  }
}))

stopTheClock()

it("says that it's busy when a change ran out of time, and pressing the button again works", async () => {
  const test = setup({}, {})
  const maya = test.as("maya")
  const { event } = await test.api.createEvent(
    { title: "Epee", startTime: at("2027-01-05T10:00"), durationMinutes: 60, isPublic: true, capacity: 1 },
    maya
  )
  const idempotencyKey = crypto.randomUUID()
  const join = async () =>
    test.api.book({ eventId: event.id, name: "Ann", email: "ann@client.test", idempotencyKey }, guest)
  time.patience = -1
  await expect(join()).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("Try again") })
  expect((await test.api.getEvent({ eventId: event.id }, maya)).event).toMatchObject({ coming: 0, seatsLeft: 1 })
  time.patience = Infinity
  await join()
  expect((await test.api.getEvent({ eventId: event.id }, maya)).event).toMatchObject({ coming: 1, seatsLeft: 0 })
  await checkEverything(test)
})
