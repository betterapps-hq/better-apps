// Everyone books on a server of their own, so nobody waits in line and only the database keeps them apart.
import { describe, expect, it, vi } from "vite-plus/test"
import {
  adminSeesAll,
  at,
  colleagues,
  everyDay,
  giveHours,
  guest,
  hostedBy,
  openTeam,
  setup,
  stopTheClock,
  type TestApp
} from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { newTurn } from "./turns.js"

vi.mock("./turns.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./turns.js")>()),
  newTurn: (): ReturnType<typeof newTurn> => ({
    start: async () => undefined,
    wait: async () => false,
    leave: () => undefined
  })
}))

stopTheClock()

const ten = at("2027-01-05T10:00")
const typed = (index: number) => ({ name: `P${index}`, email: `p${index}@client.test` })

/** How many of some people who do something at the same moment hear what. */
async function atOnce(people: number, call: (index: number) => Promise<unknown>): Promise<Record<string, number>> {
  const results = await Promise.allSettled(Array.from({ length: people }, async (_, index) => call(index)))
  const codes = results.map((one) => (one.status === "fulfilled" ? "ok" : (one.reason as { code: string }).code))
  return Object.fromEntries([...new Set(codes)].map((code) => [code, codes.filter((other) => other === code).length]))
}

async function openClub() {
  const test = setup(adminSeesAll, { isShuffled: true, people: colleagues }) as TestApp
  await giveHours(test, ["ann", "ben", "cat"], everyDay(["08:00", "20:00"]))
  return { test, api: test.api }
}

describe("on many servers", () => {
  it("everyone gets into a group event who fits", async () => {
    const { test, api } = await openClub()
    const { event } = await api.createEvent(
      { title: "Epee", startTime: ten, durationMinutes: 60, isPublic: true, capacity: 12 },
      test.as("ada")
    )
    const results = await atOnce(30, async (index) => api.book({ eventId: event.id, ...typed(index) }, guest))
    expect(results).toEqual({ ok: 12, FULL: 18 })
    await checkEverything(test)
  })

  it("a time goes to one person for each host, and a hall to one of them", async () => {
    const { test, api } = await openClub()
    const { resource } = await api.createResource({ orgId: "acme" })
    const lesson = await openTeam(test, hostedBy("ann", "ben", "cat"))
    const inHall = await openTeam(test, hostedBy("ann", "ben", "cat"), { resourceIds: [resource.id] })
    const book = (eventTypeId: string, startTime: Date) => async (index: number) =>
      api.book({ eventTypeId, startTime, ...typed(index) }, guest)
    expect(await atOnce(12, book(lesson, ten))).toEqual({ ok: 3, TAKEN: 9 })
    expect(await atOnce(12, book(inHall, at("2027-01-05T12:00")))).toEqual({ ok: 1, TAKEN: 11 })
    await checkEverything(test)
  })
})
