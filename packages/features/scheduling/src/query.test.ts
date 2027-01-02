import { queryClientFor } from "@better-apps/query"
import { expect, it, vi } from "vite-plus/test"
import { createSchedulingRepository } from "./query"

it("isolates guest bookings without putting the access key in the cache", async () => {
  const getBooking = vi.fn<(input: unknown) => Promise<unknown>>().mockResolvedValue({ booking: { id: "b" } })
  const client = { scheduling: { getBooking } }
  const { booking } = createSchedulingRepository().endpoints
  for (const key of ["private-one", "private-two", "private-one"]) {
    await booking.run(client, { bookingId: "b", key })
  }
  expect(getBooking).toHaveBeenCalledTimes(2)
  const keys = queryClientFor(client)
    .getQueryCache()
    .getAll()
    .map((query) => query.queryKey)
  expect(JSON.stringify(keys)).not.toContain("private-")
  expect(getBooking.mock.calls[1]?.[0]).toMatchObject({ key: "private-two" })
})

it("finishes a bounded calendar before declaring it loaded", async () => {
  const listEvents = vi
    .fn<(input: unknown) => Promise<unknown>>()
    .mockResolvedValueOnce({ events: [{ id: "a" }], cursor: "more" })
    .mockResolvedValueOnce({ events: [{ id: "a" }, { id: "b" }], cursor: null })
  const { listEvents: calendar } = createSchedulingRepository().endpoints
  const input = { from: "2026-08-01T00:00:00Z", to: "2026-08-08T00:00:00Z" }
  const response = await calendar.run({ scheduling: { listEvents } }, input)
  expect(response.pages).toEqual([{ events: [{ id: "a" }, { id: "b" }], cursor: null }])
  expect(listEvents.mock.calls[1]?.[0]).toEqual({ ...input, cursor: "more" })
})

it("rejects a calendar that repeats a cursor before it can report incomplete availability", async () => {
  const page = { events: [{ id: "a" }], cursor: "loop" }
  const listEvents = vi
    .fn<(input: unknown) => Promise<unknown>>()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockResolvedValue({ events: [], cursor: null })
  const { listEvents: calendar } = createSchedulingRepository().endpoints
  const input = { from: "2026-08-01T00:00:00Z", to: "2026-08-08T00:00:00Z" }
  await expect(calendar.run({ scheduling: { listEvents } }, input)).rejects.toThrow(/cursor/)
  expect(listEvents).toHaveBeenCalledTimes(2)
})

it("passes an unbounded calendar cursor once and preserves host flags across pages", async () => {
  const listEvents = vi
    .fn<(input: unknown) => Promise<unknown>>()
    .mockResolvedValueOnce({ events: [{ id: "a", viewer: { role: "host" } }], cursor: "next" })
    .mockResolvedValueOnce({ events: [{ id: "b", viewer: { role: "guest" } }], cursor: null })
  const client = { scheduling: { listEvents } }
  const { listEvents: events } = createSchedulingRepository().endpoints
  await events.run(client, {})
  await events.more(client, {})
  const data = await events.run(client, {})
  expect(data.pages).toMatchObject([
    { events: [{ viewer: { isHost: true } }] },
    { events: [{ viewer: { isHost: false } }] }
  ])
  expect(listEvents.mock.calls.map(([input]) => input)).toEqual([{}, { cursor: "next" }])
})
