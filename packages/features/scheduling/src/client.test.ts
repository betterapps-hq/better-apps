import { createBetterAppsClient } from "better-apps/client"
import { expect, it, vi } from "vite-plus/test"
import { createSchedulingClient } from "./client.js"
import { schedulingHttp } from "./http.js"

it("sends an identical write only once after a reset even when the cancelled write finishes late", async () => {
  let release = (): void => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const fetch = vi.fn<() => Promise<Response>>(async () => {
    await held
    return new Response(null, { status: 204 })
  })
  const client = createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch })
  const scheduling = createSchedulingClient(client)
  const remove = () => scheduling.write("deleteSchedule", { scheduleId: "evenings" })

  const cancelled = remove()
  scheduling.reset()
  fetch.mockClear()
  const current = remove()
  await expect(cancelled).rejects.toMatchObject({ code: "ABORTED" })
  const repeat = remove()
  release()
  await Promise.all([current, repeat])

  expect(fetch).toHaveBeenCalledTimes(1)
})

const input = { seriesId: "weekly", limit: 1 }

it.each([401, 403, 404])("clears cached attendees on HTTP %i even without a JSON error body", async (status) => {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(attendeePage("one", null))
    .mockResolvedValueOnce(new Response(null, { status }))
  const scheduling = createSchedulingClient(createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch }))
  await scheduling.load("listSeriesAttendees", input)
  expect(scheduling.find("listSeriesAttendees", input)?.data).toMatchObject({ attendees: [{ id: "one" }] })
  await scheduling.load("listSeriesAttendees", input)
  expect(scheduling.find("listSeriesAttendees", input)).toMatchObject({ state: "error", data: null, error: { status } })
})

it("forgets earlier searches for the refused event without clearing another event", async () => {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ attendees: [{ id: "one" }], cursor: null }))
    .mockResolvedValueOnce(Response.json({ attendees: [{ id: "two" }], cursor: null }))
    .mockResolvedValueOnce(Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }))
  const scheduling = createSchedulingClient(createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch }))
  const first = { eventId: "a", search: "jo" }
  const other = { eventId: "b", search: "jo" }
  await scheduling.load("listAttendees", first)
  await scheduling.load("listAttendees", other)
  await scheduling.load("listAttendees", { eventId: "a", search: "john" })
  expect(scheduling.find("listAttendees", first)).toBeUndefined()
  expect(scheduling.find("listAttendees", other)?.data).toMatchObject({ attendees: [{ id: "two" }] })
})

function attendeePage(id: string, cursor: string | null) {
  return Response.json({ attendees: [{ id }], cursor })
}

it("uses the refreshed cursor for a page requested while the list is refreshing", async () => {
  const fetch = vi
    .fn<(url: string) => Promise<Response>>()
    .mockResolvedValueOnce(attendeePage("old", "old-cursor"))
    .mockResolvedValueOnce(attendeePage("first", "current-cursor"))
    .mockResolvedValueOnce(attendeePage("second", "next-cursor"))
  const scheduling = createSchedulingClient(createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch }))
  await scheduling.load("listSeriesAttendees", input)

  const refresh = scheduling.load("listSeriesAttendees", input)
  const more = () => scheduling.loadMore("listSeriesAttendees", input)
  await Promise.all([refresh, more(), more()])

  expect(scheduling.find("listSeriesAttendees", input)?.data).toMatchObject({
    attendees: [{ id: "first" }, { id: "second" }],
    cursor: "next-cursor"
  })
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(new URL(fetch.mock.calls[2]![0], "https://app.test").searchParams.get("cursor")).toBe("current-cursor")
})

it("drops a page requested before a reset even if the next person has the same list open", async () => {
  let release = (): void => undefined
  const held = new Promise<Response>((resolve) => {
    release = () => resolve(attendeePage("late", "late-cursor"))
  })
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(attendeePage("old", "old-cursor"))
    .mockReturnValueOnce(held)
    .mockResolvedValueOnce(attendeePage("current", "current-cursor"))
  const scheduling = createSchedulingClient(createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch }))
  await scheduling.load("listSeriesAttendees", input)
  const refresh = scheduling.load("listSeriesAttendees", input)
  const more = scheduling.loadMore("listSeriesAttendees", input)
  scheduling.reset()
  await scheduling.load("listSeriesAttendees", input)
  release()
  await Promise.all([refresh, more])
  expect(scheduling.find("listSeriesAttendees", input)?.data).toMatchObject({ attendees: [{ id: "current" }] })
  expect(fetch).toHaveBeenCalledTimes(3)
})

it("keeps a failed refresh visible instead of paging from the old cursor", async () => {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(attendeePage("old", "old-cursor"))
    .mockRejectedValueOnce(new Error("Offline"))
  const scheduling = createSchedulingClient(createBetterAppsClient({ http: { scheduling: schedulingHttp }, fetch }))
  await scheduling.load("listSeriesAttendees", input)
  await Promise.all([scheduling.load("listSeriesAttendees", input), scheduling.loadMore("listSeriesAttendees", input)])
  expect(scheduling.find("listSeriesAttendees", input)).toMatchObject({
    state: "error",
    data: { attendees: [{ id: "old" }] }
  })
  expect(fetch).toHaveBeenCalledTimes(2)
})
