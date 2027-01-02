// @vitest-environment happy-dom
// The hooks in a page that talks to a real app.
import { BetterAppsProvider } from "@better-apps/react"
import { act, configure, renderHook, waitFor } from "@testing-library/react"
import { StrictMode, type ReactNode } from "react"
import { describe, expect, expectTypeOf, it } from "vite-plus/test"
import { z } from "zod"
import { at, giveHours, guest, openForBooking, setup, stopTheClock, visitor, type TestApp } from "../test/app"
import { browser } from "../test/browser"
import { createSchedulingRepository } from "./react"

stopTheClock()

const hooks = createSchedulingRepository<TestApp["app"]>().views
const january = { from: "2027-01-01T00:00:00Z", to: "2027-02-01T00:00:00Z", timeZone: "Europe/London" }
const february = { from: "2027-02-01T00:00:00Z", to: "2027-03-01T00:00:00Z", timeZone: "Europe/London" }
const day = (date: string) => ({ from: `${date}T00:00:00Z`, to: `${date}T23:59:00Z`, timeZone: "Europe/London" })
const ten = "2027-01-05T10:00:00.000Z"
const eleven = "2027-01-05T11:00:00.000Z"

function page<Test extends Parameters<typeof browser>[0]>(test: Test, userId: string | null = null) {
  const server = browser(test, userId)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StrictMode>
      <BetterAppsProvider client={server.client}>{children}</BetterAppsProvider>
    </StrictMode>
  )
  /** Shows a hook, or several in one object, until all have loaded. */
  const show = async <Result extends { state: string }, Props = undefined>(
    hook: (props: Props) => Result,
    initialProps?: NoInfer<Props>
  ) => {
    const view = renderHook(hook, { wrapper, ...(initialProps === undefined ? {} : { initialProps }) })
    await waitFor(() => {
      const states = [view.result.current, ...Object.values(view.result.current)].map(
        (one) => (one as { state?: string } | null)?.state
      )
      expect(states).not.toContain("loading")
    })
    return view
  }
  return { ...server, show }
}

// Some databases that the tests run on take longer than the second that this library waits.
configure({ asyncUtilTimeout: 10_000 })

/** Waits until nothing newer is on its way. */
const settled = async ({ result }: { result: { current: { state: string; isRefreshing: boolean } } }) =>
  waitFor(() => {
    expect(result.current.state).not.toBe("loading")
    expect(result.current.isRefreshing).toBe(false)
  })

const startsOf = (slots: readonly { startTime: string }[]) => slots.map(({ startTime }) => startTime)

describe("useAvailability", () => {
  it("shows a month by day, and books a slot", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, asked } = page(test)
    const view = await show(() => hooks.useAvailability({ eventTypeId, ...january }))
    const { result } = view
    // Strict mode shows everything twice, and it's still asked for once.
    expect(asked()).toEqual(["GET /availability"])
    expect(result.current.days).toHaveLength(31)
    expect(result.current.days[1]).toEqual({ date: "2027-01-02", slots: [] })
    expect(result.current.days[4]?.slots[2]?.startTime).toBe(ten)
    const booked = await act(async () => result.current.book({ startTime: ten, ...visitor }))
    expect(booked).toMatchObject({ booking: { status: "confirmed", name: "Vic Visitor" }, key: expect.any(String) })
    expect(booked?.booking.timeZone).toBe("Europe/London")
    await settled(view)
    expect(startsOf(result.current.slots)).not.toContain(ten)
    expect(result.current).toMatchObject({ state: "ready", writeError: null })
  })

  it("keeps the last month on screen while the next one loads, and not another event type's", async () => {
    const test = setup()
    const first = await openForBooking(test)
    const second = await openForBooking(test)
    const { show, hold } = page(test)
    type Input = { eventTypeId: string; from: string; to: string; timeZone: string } | null
    const view = await show<ReturnType<typeof hooks.useAvailability>, Input>((input) => hooks.useAvailability(input), {
      eventTypeId: first.id,
      ...january
    })
    const release = hold("GET /availability")
    view.rerender({ eventTypeId: first.id, ...february })
    expect(view.result.current).toMatchObject({ state: "ready", isRefreshing: true })
    expect(view.result.current.days[0]?.date).toBe("2027-01-01")
    act(release)
    await settled(view)
    expect(view.result.current.days[0]?.date).toBe("2027-02-01")
    view.rerender({ eventTypeId: second.id, ...february })
    expect(view.result.current).toMatchObject({ state: "loading", days: [], slots: [], isRefreshing: false })
    view.rerender(null)
    expect(view.result.current).toMatchObject({ state: "idle", days: [], slots: [] })
  })

  it.each(["new", "cached"])("keeps slots hidden when opening a %s month after access is denied", async (month) => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, hold } = page(test)
    const view = await show((range: typeof january) => hooks.useAvailability({ eventTypeId, ...range }), january)
    expect(view.result.current.slots.length).toBeGreaterThan(0)
    if (month === "cached") {
      view.rerender(february)
      await settled(view)
    }
    expect(view.result.current.days[0]?.date).toBe(month === "cached" ? "2027-02-01" : "2027-01-01")

    await test.api.updateEventType({ eventTypeId, isPublic: false }, test.as("maya"))
    await act(() => view.result.current.refresh())
    expect(view.result.current).toMatchObject({ error: { code: "UNAUTHENTICATED" }, slots: [], days: [] })

    const release = hold("GET /availability")
    try {
      view.rerender(month === "cached" ? january : february)
      expect(view.result.current).toMatchObject({ state: "loading", slots: [], days: [] })
    } finally {
      release()
      await settled(view)
    }
    expect(view.result.current).toMatchObject({ error: { code: "UNAUTHENTICATED" }, slots: [], days: [] })

    await test.api.updateEventType({ eventTypeId, isPublic: true }, test.as("maya"))
    await act(() => view.result.current.refresh())
    expect(view.result.current.slots.length).toBeGreaterThan(0)
  })

  it("keeps the previous month visible when the next one fails to load offline", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, dropped } = page(test)
    const view = await show((range: typeof january) => hooks.useAvailability({ eventTypeId, ...range }), january)
    const slots = view.result.current.slots
    dropped.before = 1
    view.rerender(february)
    await settled(view)
    expect(view.result.current.error).toMatchObject({ code: "NETWORK_ERROR" })
    expect(view.result.current.slots).toBe(slots)
    expect(view.result.current.days[0]?.date).toBe("2027-01-01")
  })

  it("books once for a double click, and for another try after the connection dropped", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, dropped, asked } = page(test)
    const view = await show(() => hooks.useAvailability({ eventTypeId, ...january }))
    const book = async (startTime: string) => view.result.current.book({ startTime, ...visitor })
    asked()
    const [once, twice] = await act(async () => Promise.all([book(ten), book(ten)]))
    expect(twice?.booking.id).toBe(once?.booking.id)
    expect(asked().filter((request) => request === "POST /bookings")).toHaveLength(1)
    await settled(view)
    // The server booked this one, and the answer got lost.
    dropped.after = 1
    await act(async () => expect(await book(eleven)).toBeNull())
    expect(view.result.current.writeError).toMatchObject({ code: "NETWORK_ERROR" })
    const again = await act(async () => book(eleven))
    expect(again?.events[0]?.startTime).toBe(eleven)
    expect(view.result.current.writeError).toBeNull()
    expect((await test.api.listBookings({ orgId: "acme" })).bookings).toHaveLength(2)
  })

  it("says that a slot is taken, and shows what's left", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, hold } = page(test)
    const view = await show(() => hooks.useAvailability({ eventTypeId, ...january }))
    await test.api.book({ eventTypeId, startTime: ten, name: "Kim Lee", email: "kim@client.test" }, guest)
    expect(startsOf(view.result.current.slots)).toContain(ten)
    const release = hold("POST /bookings")
    let answer: Promise<unknown> = Promise.resolve()
    act(() => void (answer = view.result.current.book({ startTime: ten, ...visitor })))
    expect(view.result.current.isPending()).toBe(true)
    release()
    await act(async () => expect(await answer).toBeNull())
    expect(view.result.current.isPending()).toBe(false)
    expect(view.result.current.writeError).toMatchObject({ code: "TAKEN" })
    await settled(view)
    expect(startsOf(view.result.current.slots)).not.toContain(ten)
  })

  it("loads again when someone comes back to the page, only if the app asks for it", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, asked } = page(test)
    const comeBack = () => act(() => void document.dispatchEvent(new Event("visibilitychange")))
    const view = await show(
      (refreshOnFocus: boolean) => hooks.useAvailability({ eventTypeId, ...january, refreshOnFocus }),
      false
    )
    comeBack()
    expect(asked()).toHaveLength(1)
    view.rerender(true)
    comeBack()
    expect(view.result.current.isRefreshing).toBe(true)
    await settled(view)
    expect(asked()).toHaveLength(1)
  })

  it("books the event type of the slot that was picked, for someone at the front desk", async () => {
    const test = setup()
    const [first, second] = [await openForBooking(test), await openForBooking(test)]
    const { show } = page(test, "ada")
    const { result } = await show(() =>
      hooks.useAvailability({ eventTypeId: [first.id, second.id], hostId: "maya", ...january })
    )
    const { eventTypeId, startTime } = result.current.slots.find((slot) => slot.eventTypeId === second.id)!
    const booked = await act(async () => result.current.book({ eventTypeId, startTime, person: { name: "Kim Lee" } }))
    expect(result.current.writeError).toBeNull()
    expect(booked).toMatchObject({ booking: { name: "Kim Lee", timeZone: null }, events: [{ eventTypeId: second.id }] })
  })
})

describe("useAvailability for people", () => {
  it("shows when they're all free, by day, and has nothing to book", async () => {
    const test = setup()
    await giveHours(test, ["maya", "theo"])
    const { id: eventTypeId } = await openForBooking(test, { durationMinutes: 60 })
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const { show, asked } = page(test, "maya")
    type Input = { userIds: string[]; from: string; to: string; timeZone: string; durationMinutes?: number } | null
    const view = await show<ReturnType<typeof hooks.useAvailability>, Input>(
      (input) => hooks.useAvailability(input as Exclude<Input, null>),
      { userIds: ["maya", "theo"], ...day("2027-01-05") }
    )
    expect(view.result.current.slots).toEqual([
      { startTime: "2027-01-05T09:00:00.000Z", endTime: ten, eventTypeId: null, seatsLeft: null },
      { startTime: eleven, endTime: "2027-01-05T17:00:00.000Z", eventTypeId: null, seatsLeft: null }
    ])
    expect(view.result.current.days).toMatchObject([{ date: "2027-01-05", slots: [{}, {}] }])
    view.rerender({ userIds: ["maya", "theo"], ...day("2027-01-05"), durationMinutes: 60 })
    await settled(view)
    expect(view.result.current.slots).toHaveLength(7)
    asked()
    view.rerender(null)
    expect(view.result.current).toMatchObject({ state: "idle", slots: [], days: [] })
    expect(asked()).toEqual([])
    const ofPeople = () => hooks.useAvailability({ userIds: ["maya"], ...january })
    expectTypeOf(ofPeople).returns.not.toHaveProperty("book")
  })

  it("says that it's only for colleagues", async () => {
    const test = setup()
    const { show } = page(test, "maya")
    const { result } = await show(() => hooks.useAvailability({ userIds: ["maya", "gus"], ...january }))
    expect(result.current).toMatchObject({ state: "error", error: { code: "FORBIDDEN" } })
  })
})

describe("useBooking", () => {
  async function booked(startTime = ten) {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
    return { test, eventTypeId, target: { bookingId: booking.id, key: key ?? "" }, eventId: events[0]!.id }
  }

  it("moves, changes and cancels, and shows each at once", async () => {
    const { test, target } = await booked()
    const { show } = page(test)
    const view = await show(() => hooks.useBooking(target))
    const { result } = view
    expect(result.current).toMatchObject({
      viewer: { canReschedule: true, isHost: false },
      events: [{ startTime: ten }]
    })
    await act(async () => result.current.reschedule({ startTime: eleven, reason: "Running late" }))
    expect(result.current.events[0]).toMatchObject({ startTime: eleven, reason: "Running late" })
    await act(async () => result.current.update({ name: "Victor" }))
    expect(result.current.booking?.name).toBe("Victor")
    await act(async () => result.current.cancel({ reason: "Ill" }))
    expect(result.current).toMatchObject({ booking: { status: "cancelled" }, viewer: { canCancel: false } })
    await settled(view)
    expect(result.current).toMatchObject({ state: "ready", events: [{ reason: "Ill" }] })
    expect(await act(async () => result.current.reschedule({ startTime: ten }))).toBeNull()
    expect(result.current.writeError).not.toBeNull()
  })

  it("goes on with the new key after another address, in every hook that has the old one", async () => {
    const { test, target } = await booked()
    const { show } = page(test)
    const view = await show(() => hooks.useBooking(target))
    const changed = await act(async () => view.result.current.update({ email: "vic@work.test" }))
    expect(changed?.key).toEqual(expect.any(String))
    expect(changed?.key).not.toBe(target.key)
    await settled(view)
    expect(view.result.current).toMatchObject({ state: "ready", booking: { email: "vic@work.test" } })
    await act(async () => view.result.current.cancel())
    expect(view.result.current.booking?.status).toBe("cancelled")
  })

  it("finds the newest key after the address changed twice, from a page that still has the first", async () => {
    const { test, target } = await booked()
    const { show } = page(test)
    const older = await show(() => hooks.useBooking(target))
    const first = await act(async () => older.result.current.update({ email: "vic@work.test" }))
    const newer = await show(() => hooks.useBooking({ ...target, key: first!.key! }))
    await act(async () => newer.result.current.update({ email: "vic@home.test" }))
    await settled(older)
    expect(older.result.current).toMatchObject({ state: "ready", booking: { email: "vic@home.test" } })
    // It changes once more from the oldest page, and the newer one goes on too.
    await act(async () => older.result.current.update({ email: "vic@client.test" }))
    await settled(newer)
    expect(newer.result.current).toMatchObject({ state: "ready", booking: { email: "vic@client.test" } })
    await act(async () => newer.result.current.cancel())
    expect(newer.result.current.booking?.status).toBe("cancelled")
  })

  it("lets a host ask for another time, and whoever booked keep theirs", async () => {
    const { test, target } = await booked()
    const host = page(test, "maya")
    const asking = await host.show(() => hooks.useBooking({ bookingId: target.bookingId }))
    expect(asking.result.current.viewer.isHost).toBe(true)
    await act(async () =>
      asking.result.current.requestReschedule({
        answer: "maybe",
        comment: "Could we?",
        proposedTime: { startTime: eleven }
      })
    )
    const { result } = await page(test).show(() => hooks.useBooking(target))
    expect(result.current).toMatchObject({
      viewer: { mustAnswer: true },
      events: [{ rescheduleRequest: { comment: "Could we?", proposedTime: { startTime: eleven } } }]
    })
    await act(async () => result.current.answer({ answer: "yes", comment: "I'd rather not." }))
    expect(result.current).toMatchObject({
      viewer: { mustAnswer: false },
      events: [{ rescheduleRequest: null, comment: "I'd rather not." }]
    })
  })

  it("answers the request that's on screen, and never one the host hasn't seen", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true })
    const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const { bookingId, eventId } = { bookingId: booking.id, eventId: events[0]!.id }
    const { show } = page(test, "maya")
    const view = await show(() => hooks.useBooking({ bookingId }))
    const { result } = view
    expect(result.current).toMatchObject({ booking: { status: "pending" }, viewer: { canDecide: true } })
    await test.api.rescheduleBooking({ bookingId, eventId, key: key ?? "", startTime: eleven }, guest)
    // The page still shows ten.
    expect(await act(async () => result.current.confirm())).toBeNull()
    expect(result.current.writeError).toMatchObject({ code: "CONFLICT" })
    await settled(view)
    expect(result.current.events[0]).toMatchObject({ startTime: eleven, status: "pending" })
    await act(async () => result.current.confirm())
    expect(result.current).toMatchObject({
      booking: { status: "confirmed", requestId: null },
      viewer: { canDecide: false },
      writeError: null
    })
    expect(await act(async () => result.current.decline({ reason: "Too late" }))).toBeNull()
    expect(result.current.writeError).toMatchObject({ code: "CONFLICT" })
  })

  it("loads the open times again when a move is refused", async () => {
    const { test, target, eventTypeId } = await booked()
    const { show } = page(test)
    const view = await show(() => {
      const times = hooks.useAvailability({ eventTypeId, ...day("2027-01-05"), ...target })
      return { ...times, moving: hooks.useBooking(target) }
    })
    await waitFor(() => expect(view.result.current.moving.state).toBe("ready"))
    await test.api.book({ eventTypeId, startTime: eleven, name: "Kim Lee", email: "kim@client.test" }, guest)
    expect(startsOf(view.result.current.slots)).toContain(eleven)
    await act(async () => expect(await view.result.current.moving.reschedule({ startTime: eleven })).toBeNull())
    expect(view.result.current.moving.writeError).toMatchObject({ code: "TAKEN" })
    await settled(view)
    expect(startsOf(view.result.current.slots)).toContain(ten)
    expect(startsOf(view.result.current.slots)).not.toContain(eleven)
  })

  it("has nothing for someone who can't see it, and says why", async () => {
    const { test, target } = await booked()
    const { result } = await page(test).show(() => hooks.useBooking({ ...target, key: "wrong" }))
    expect(result.current).toMatchObject({
      state: "error",
      error: { code: "NOT_FOUND" },
      booking: null,
      viewer: { role: null, canCancel: false }
    })
    expect(await act(async () => result.current.reschedule({ startTime: ten }))).toBeNull()
    expect(result.current.writeError).toMatchObject({ code: "INVALID_INPUT" })
  })

  it("keeps what was there when loading it again fails", async () => {
    const { test, target } = await booked()
    const { show, dropped } = page(test)
    const { result } = await show(() => hooks.useBooking(target))
    dropped.before = 1
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({
      state: "error",
      error: { code: "NETWORK_ERROR" },
      booking: { name: "Vic Visitor" }
    })
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ state: "ready", error: null })
  })
})

describe("lists", () => {
  async function busy(count: number) {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { durationMinutes: 15 })
    for (let index = 0; index < count; index += 1) {
      const startTime = new Date(at(`2027-01-0${5 + Math.floor(index / 30)}T09:00`).getTime() + (index % 30) * 900_000)
      await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
    }
    return test
  }

  it("adds pages, keeps them when something changes, and says which one is on its way", async () => {
    const { show, hold } = page(await busy(5), "maya")
    const view = await show(() => hooks.useBookings({ limit: 2, status: "confirmed" }))
    const { result } = view
    expect(result.current).toMatchObject({ hasMore: true, bookings: [{ viewer: { isHost: true } }, {}] })
    await act(async () => result.current.loadMore())
    expect(result.current.bookings).toHaveLength(4)
    const [first, second] = result.current.bookings.map(({ booking }) => booking)
    const release = hold("PUT /bookings/:id/cancellation")
    let answer: Promise<unknown> = Promise.resolve()
    act(() => void (answer = result.current.cancel(first!, { reason: "Ill" })))
    expect([result.current.isPending(first!.id), result.current.isPending(second!.id)]).toEqual([true, false])
    release()
    await act(async () => expect(await answer).toMatchObject({ booking: { status: "cancelled" } }))
    expect(result.current.isPending()).toBe(false)
    await settled(view)
    expect(result.current.bookings).toHaveLength(4)
    expect(result.current.hasMore).toBe(false)
    expect(result.current.bookings[0]?.booking.id).toBe(second!.id)
  })

  it("lets a host go through what's waiting for an answer", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true })
    for (const startTime of [ten, eleven]) {
      await test.api.book({ eventTypeId, startTime, ...visitor }, guest)
    }
    const { show } = page(test, "maya")
    const view = await show(() => hooks.useBookings({ status: "pending" }))
    const { result } = view
    const [first, second] = result.current.bookings.map(({ booking }) => booking)
    await act(async () => expect(await result.current.confirm(first!)).toMatchObject({ booking: { id: first!.id } }))
    await act(async () =>
      expect(await result.current.decline(second!, { reason: "Full" })).toMatchObject({
        booking: { status: "declined" },
        events: [{ reason: "Full" }]
      })
    )
    await settled(view)
    expect(result.current.bookings).toEqual([])
  })

  it("has a whole week before it's ready, and lets a host drag something in it", async () => {
    const { show } = page(await busy(52), "maya")
    const view = await show(() => hooks.useEvents({ from: "2027-01-04T00:00:00Z", to: "2027-01-11T00:00:00Z" }))
    const { result } = view
    expect(result.current).toMatchObject({ hasMore: false, isRefreshing: false })
    expect(result.current.events).toHaveLength(52)
    const dragged = result.current.events[51]!
    expect(dragged.viewer).toMatchObject({ role: "host", isHost: true })
    await act(async () => result.current.update(dragged, { startTime: "2027-01-08T15:00:00Z" }))
    expect(result.current.events.find(({ id }) => id === dragged.id)).toMatchObject({
      startTime: "2027-01-08T15:00:00.000Z",
      endTime: "2027-01-08T15:15:00.000Z",
      viewer: { isHost: true }
    })
    await act(async () => result.current.cancel(dragged))
    await settled(view)
    expect(result.current.events).toHaveLength(51)
  })
})

describe("a group event", () => {
  const maya = "maya"
  const openGroupEvent = async (settings: object = {}) => {
    const test = setup()
    const input = { title: "Beginner epee", startTime: ten, durationMinutes: 60, isPublic: true, ...settings }
    const { event } = await test.api.createEvent(input, test.as(maya))
    return { test, eventId: event.id }
  }

  it("is made in a list, and someone signs up for it on its own page", async () => {
    const test = setup()
    const list = await page(test, maya).show(() => hooks.useEvents({ from: january.from, to: january.to }))
    expect(list.result.current).toMatchObject({ events: [], canCreate: true })
    const input = { title: "Beginner epee", startTime: ten, durationMinutes: 60, capacity: 2, isPublic: true }
    const made = await act(async () => list.result.current.create(input))
    const eventId = made!.event.id
    await settled(list)
    expect(list.result.current.events).toMatchObject([{ id: eventId, title: "Beginner epee", seatsLeft: 2 }])

    const { show, asked } = page(test)
    const { result } = await show(() => hooks.useEvent(eventId))
    expect(result.current.viewer).toMatchObject({ canBook: true, isHost: false })
    asked()
    const booked = await act(async () => result.current.book({ ...visitor }))
    expect(booked).toMatchObject({ booking: { status: "confirmed" }, events: [{ id: eventId }] })
    expect(asked()[0]).toBe("POST /bookings")
    await waitFor(() => expect(result.current.event).toMatchObject({ coming: 1, seatsLeft: 1 }))
  })

  it("isn't booked for a time that changed since the page was loaded", async () => {
    const { test, eventId } = await openGroupEvent()
    const { result } = await page(test).show(() => hooks.useEvent(eventId))
    await test.api.updateEvent({ eventId, startTime: eleven }, test.as(maya))
    await act(async () => expect(await result.current.book({ ...visitor })).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "CONFLICT" })
    await waitFor(() => expect(result.current.event?.startTime).toBe(eleven))
  })

  it("asks a long list of people in groups, and says who's coming and who came", async () => {
    const { test, eventId } = await openGroupEvent()
    const { show, asked } = page(test, maya)
    const event = await show(() => hooks.useEvent(eventId))
    const list = await show((filter: { status?: "invited" }) => hooks.useAttendees({ eventId }, filter), {})
    expect(list.result.current).toMatchObject({ attendees: [], counts: { status: { invited: 0 } } })
    asked()
    const people = Array.from({ length: 130 }, (_, index) => ({ email: `p${index}@client.test` }))
    const invited = await act(async () => event.result.current.invite({ people: [...people, { userId: "priya" }] }))
    expect(invited).toMatchObject({ alreadyIn: [] })
    expect(invited?.bookings).toHaveLength(131)
    expect(asked().filter((request) => request === "POST /events/:id/invitations")).toHaveLength(2)
    await settled(list)
    expect(list.result.current.counts?.status.invited).toBe(131)
    expect(list.result.current.hasMore).toBe(true)
    await act(async () => list.result.current.loadMore())
    expect(list.result.current.attendees).toHaveLength(40)

    // Everyone on the page, in one click.
    const shown = list.result.current.attendees
    const marked = await act(async () => list.result.current.mark(shown, true))
    expect(marked?.attendees).toHaveLength(shown.length)
    await settled(list)
    expect(list.result.current.counts?.attended).toMatchObject({ true: shown.length })
    let unmarked: Promise<unknown> = Promise.resolve()
    act(() => {
      unmarked = list.result.current.mark(shown[0]!, null)
    })
    // Only that row waits.
    const waits = shown.slice(0, 2).map(({ bookingId }) => list.result.current.isPending(bookingId!))
    expect(waits).toEqual([true, false])
    await act(async () => unmarked)
    await settled(list)
    expect(list.result.current.counts?.attended).toMatchObject({ true: shown.length - 1 })
  })

  it("stops at the first group of invitations that's refused, and says why", async () => {
    const { test, eventId } = await openGroupEvent({ capacity: 2 })
    const { result } = await page(test, "sam").show(() => hooks.useEvent(eventId))
    await act(async () => expect(await result.current.invite({ people: [{ email: "p@client.test" }] })).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "FORBIDDEN" })
    const attendees = await page(test, "sam").show(() => hooks.useAttendees({ eventId }))
    // Someone who only sees names has no booking to mark.
    for (const bookingId of [null, "nobody"]) {
      await act(async () => expect(await attendees.result.current.mark({ bookingId }, true)).toBeNull())
      expect(attendees.result.current.writeError).toMatchObject({ code: "FORBIDDEN" })
    }
    expect((await page(test, "sam").show(() => hooks.useAttendees(null))).result.current.state).toBe("idle")
  })

  it("takes the answer of someone who was invited, from the link they got", async () => {
    const { test, eventId } = await openGroupEvent({ capacity: 2 })
    const { bookings } = await test.api.invite({ eventId, people: [{ email: "ann@client.test" }] }, test.as(maya))
    const bookingId = bookings[0]!.id
    const { keys } = await test.api.getBookingKeys({ bookingIds: [bookingId] })
    const { show, asked } = page(test)
    const { result } = await show(() => hooks.useBooking({ bookingId, key: keys[bookingId]! }))
    expect(result.current).toMatchObject({ booking: { status: "invited" }, viewer: { mustAnswer: true } })
    asked()
    await act(async () => result.current.answer({ answer: "yes", comment: "Can't wait" }))
    expect(asked()[0]).toBe("PUT /bookings/:id/answer")
    expect(result.current).toMatchObject({ booking: { status: "confirmed" }, viewer: { mustAnswer: false } })
    await act(async () => result.current.answer({ answer: "no" }))
    expect(result.current).toMatchObject({ booking: { status: "invited" } })
  })
})

describe("a series", () => {
  const openSeries = async (settings: object = {}) => {
    const test = setup()
    const { seriesId } = await test.api.createEvent(
      {
        title: "Epee for beginners",
        startTime: ten,
        durationMinutes: 60,
        timeZone: "UTC",
        recurrence: "FREQ=WEEKLY;COUNT=4",
        isPublic: true,
        ...settings
      },
      test.as("maya")
    )
    return { test, seriesId: seriesId! }
  }

  it("shows the series, and signs someone up for all of it once", async () => {
    const { test, seriesId } = await openSeries({ capacity: 5 })
    const { show, asked } = page(test, "sam")
    const view = await show(() => ({ ...hooks.useSeries(seriesId), dates: hooks.useEvents({ seriesId }) }))
    const { result } = view
    expect(result.current).toMatchObject({
      series: { id: seriesId, title: "Epee for beginners", lastStartTime: "2027-01-26T10:00:00.000Z" },
      viewer: { canBook: true, isHost: false }
    })
    await settled({ result: { current: result.current.dates } })
    asked()
    const booked = await act(async () => {
      const both = await Promise.all([result.current.book(), result.current.book()])
      return both[0]
    })
    expect(booked?.events).toHaveLength(4)
    expect(asked().filter((request) => request === "POST /bookings")).toHaveLength(1)
    await waitFor(() => expect(result.current.viewer).toMatchObject({ canBook: false, canCancel: true }))
    await waitFor(() => expect(result.current.dates.events.map(({ coming }) => coming)).toEqual([1, 1, 1, 1]))
  })

  it("moves, ends and is called off from its own page and from a list", async () => {
    const { test, seriesId } = await openSeries()
    const { show } = page(test, "maya")
    const list = await show(() => hooks.useSeriesList({ hostId: "maya" }))
    const { result } = await show(() => hooks.useSeries(seriesId))
    expect(list.result.current.series).toMatchObject([{ id: seriesId, viewer: { isHost: true, canManage: true } }])
    const moved = await act(async () => result.current.update({ startTime: eleven, reason: "The hall is taken" }))
    expect(moved?.overlaps).toEqual([])
    expect(result.current.series?.startTime).toBe(eleven)
    expect(list.result.current.series[0]?.startTime).toBe(eleven)
    await settled(list)
    const [listed] = list.result.current.series
    await act(async () => list.result.current.update(listed!, { title: "Epee" }))
    expect(result.current.series?.title).toBe("Epee")
    await act(async () => result.current.cancel({ reason: "The end" }))
    expect(result.current.series?.status).toBe("cancelled")
    await waitFor(() => expect(list.result.current.series).toEqual([]))
    await act(async () => expect(await list.result.current.cancel({ id: "nope" })).toBeNull())
    expect(list.result.current.writeError).toMatchObject({ code: "NOT_FOUND" })
    expect(list.result.current.isPending()).toBe(false)
  })

  it("invites a long list, in groups that go by how many dates there are", async () => {
    const { test, seriesId } = await openSeries({ recurrence: "FREQ=DAILY;COUNT=30" })
    const { show, asked } = page(test, "maya")
    const { result } = await show(() => hooks.useSeries(seriesId))
    asked()
    const people = Array.from({ length: 70 }, (_, index) => ({ email: `p${index}@client.test` }))
    const answer = await act(async () => result.current.invite({ people, comment: "Bring a glove" }))
    expect(answer?.bookings.map(({ email }) => email)).toEqual(people.map(({ email }) => email))
    // 1,000 places at once are 33 people for 30 dates. So 70 and 35 are too many, and then it's 18 at a time.
    expect(asked().filter((request) => request === "POST /series/:id/invitations")).toHaveLength(2 + 4)
    const again = await act(async () => result.current.invite({ people: people.slice(0, 3) }))
    expect(again).toMatchObject({ bookings: [], alreadyIn: people.slice(0, 3) })
  })

  it("keeps the groups before one that's refused, and says who it's about in the whole list", async () => {
    const { test, seriesId } = await openSeries({ recurrence: "FREQ=DAILY;COUNT=30" })
    const { show } = page(test, "maya")
    const { result } = await show(() => hooks.useSeries(seriesId))
    const people = Array.from({ length: 50 }, (_, index) => ({ email: `p${index}@client.test` }))
    await act(async () => expect(await result.current.invite({ people: [...people, { userId: "gus" }] })).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "INVALID_INPUT", issues: [{ path: ["people", 50] }] })
    // Two groups of 26 and 25. Everyone in the first is in, and sending the rest again adds only those.
    const again = await act(async () => result.current.invite({ people }))
    expect(again?.alreadyIn).toHaveLength(26)
    expect(again?.bookings).toHaveLength(24)
  })

  it("invites nobody of a group with someone who can't be", async () => {
    const { test, seriesId } = await openSeries()
    const { show, asked } = page(test, "maya")
    const { result } = await show(() => hooks.useSeries(seriesId))
    asked()
    const people = [{ email: "ann@client.test" }, { userId: "theo" }, { userId: "gus" }]
    await act(async () => expect(await result.current.invite({ people })).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "INVALID_INPUT", issues: [{ path: ["people", 2] }] })
    expect(asked()).toEqual(["POST /series/:id/invitations"])
  })

  it("shows who's in a series as a whole, adds a long list to it, and takes a no for one date", async () => {
    const { test, seriesId } = await openSeries({
      recurrence: "FREQ=DAILY;COUNT=30",
      bookedAsWhole: true,
      capacity: 60,
      startTime: ten
    })
    const { booking } = await test.api.book({ seriesId }, test.as("theo"))
    const desk = page(test, "maya")
    const { result } = await desk.show(() => ({
      ...hooks.useSeries(seriesId),
      list: hooks.useAttendees({ seriesId }, { status: "confirmed" })
    }))
    expect(result.current.list).toMatchObject({
      attendees: [{ userId: "theo", status: "confirmed", attended: null }],
      counts: { status: { confirmed: 1 }, answer: { yes: 1 } },
      hasMore: false
    })
    desk.asked()
    const people = Array.from({ length: 70 }, (_, index) => ({ name: `P${index}`, email: `p${index}@client.test` }))
    const answer = await act(async () => result.current.addAttendees({ people: [{ userId: "theo" }, ...people] }))
    expect(answer?.bookings.map(({ email }) => email)).toEqual(people.slice(0, 59).map(({ email }) => email))
    expect(answer?.alreadyIn).toEqual([{ userId: "theo" }])
    expect(answer?.noRoom).toEqual(people.slice(59))
    expect(desk.asked().filter((request) => request === "POST /series/:id/attendees").length).toBeGreaterThan(2)
    await waitFor(() => expect(result.current.list.counts?.status.confirmed).toBe(60))
    expect(result.current.list).toMatchObject({ hasMore: true })
    await act(async () => result.current.list.loadMore())
    await act(async () => result.current.list.loadMore())
    expect(result.current.list.attendees).toHaveLength(60)

    const own = await page(test, "theo").show(() => hooks.useBooking({ bookingId: booking.id }))
    const { id: eventId } = own.result.current.events[3]!
    await act(async () => own.result.current.answer({ eventId, answer: "no", comment: "Away" }))
    expect(own.result.current.events[3]).toMatchObject({ status: "confirmed", answer: "no", comment: "Away" })
    expect(own.result.current.viewer).toMatchObject({ canCancel: true, canReschedule: false })
    await act(async () => own.result.current.cancel())
    expect(own.result.current.booking).toMatchObject({ status: "cancelled" })
  })

  it("books an appointment several times", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test, { recurrence: "FREQ=WEEKLY", maxOccurrences: 4 })
    const { result } = await page(test).show(() => hooks.useAvailability({ eventTypeId, ...january }))
    await test.api.book({ eventTypeId, startTime: "2027-01-12T10:00:00Z", ...visitor }, guest)
    const input = { startTime: ten, recurrenceCount: 3, ...visitor }
    await act(async () => expect(await result.current.book(input)).toBeNull())
    expect(result.current.writeError).toMatchObject({
      code: "TAKEN",
      issues: [{ path: ["2027-01-12T10:00:00.000Z"] }]
    })
    const booked = await act(async () => result.current.book({ ...input, skipTaken: true }))
    expect(startsOf(booked!.events)).toEqual([ten, "2027-01-19T10:00:00.000Z"])
  })
})

describe("a waitlist", () => {
  const open = async (settings: object = {}) => {
    const test = setup()
    const { event, seriesId } = await test.api.createEvent(
      {
        title: "Epee",
        startTime: ten,
        durationMinutes: 60,
        timeZone: "UTC",
        isPublic: true,
        capacity: 1,
        waitlist: {},
        ...settings
      },
      test.as("maya")
    )
    return { test, eventId: event.id, seriesId: seriesId! }
  }

  it("is joined on the page of a full event, and a place that's held is taken from the booking's own", async () => {
    const { test, eventId } = await open({ waitlist: { mustConfirm: true } })
    const ann = await test.api.book({ eventId, ...visitor }, guest)
    const { show, asked } = page(test, "sam")
    const { result } = await show(() => hooks.useEvent(eventId))
    expect(result.current.viewer).toMatchObject({ canBook: false, canJoinWaitlist: true })
    await act(async () => expect(await result.current.book()).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "FULL" })
    const joined = await act(async () => result.current.book({ waitlist: true }))
    expect(joined?.booking).toMatchObject({ status: "waitlisted" })
    await waitFor(() => expect(result.current.event).toMatchObject({ seatsLeft: 0, waitlisted: 1 }))
    expect(result.current.viewer).toMatchObject({ canJoinWaitlist: false, canCancel: true })

    const own = await show(() => hooks.useBooking({ bookingId: joined!.booking.id }))
    expect(own.result.current).toMatchObject({ events: [{ waitlistPosition: 1 }], viewer: { mustAnswer: false } })
    await test.api.cancelBooking({ bookingId: ann.booking.id, key: ann.key! }, guest)
    await act(async () => own.result.current.refresh())
    expect(own.result.current).toMatchObject({ booking: { status: "offered" }, viewer: { mustAnswer: true } })
    expect(own.result.current.events[0]?.answerBy).toBe(new Date(Date.now() + 10 * 60_000).toISOString())
    asked()
    await act(async () => own.result.current.answer({ answer: "yes" }))
    expect(asked()[0]).toBe("PUT /bookings/:id/answer")
    expect(own.result.current).toMatchObject({ booking: { status: "confirmed" }, viewer: { mustAnswer: false } })
  })

  it("lets a host give someone in the list a place, also when the event is full", async () => {
    const { test, eventId } = await open()
    await test.api.book({ eventId }, test.as("theo"))
    const { booking } = await test.api.book({ eventId, waitlist: true }, test.as("sam"))
    const { show, asked } = page(test, "maya")
    const { result } = await show(() => hooks.useAttendees({ eventId }, { status: "waitlisted" }))
    expect(result.current.attendees).toMatchObject([{ bookingId: booking.id, waitlistPosition: 1 }])
    asked()
    let promoting: Promise<unknown> = Promise.resolve()
    act(() => {
      promoting = result.current.promote(result.current.attendees[0]!)
    })
    expect([result.current.isPending(), result.current.isPending(booking.id)]).toEqual([true, true])
    await act(async () => promoting)
    expect(asked()[0]).toBe("PUT /bookings/:id/events/:id/promotion")
    await waitFor(() => expect(result.current.attendees).toEqual([]))
    expect(result.current.counts?.status).toMatchObject({ confirmed: 2, waitlisted: 0 })
  })

  it("lets a host promote someone for one date of a series, or for all that they wait for", async () => {
    const { test, seriesId } = await open({ recurrence: "FREQ=WEEKLY;COUNT=3" })
    await test.api.book({ seriesId }, test.as("theo"))
    const { booking } = await test.api.book({ seriesId, waitlist: true }, test.as("sam"))
    const { result } = await page(test, "maya").show(() => hooks.useBooking({ bookingId: booking.id }))
    const statuses = () => result.current.events.map(({ status }) => status)
    expect(statuses()).toEqual(["waitlisted", "waitlisted", "waitlisted"])
    await act(async () => result.current.promote({ eventId: result.current.events[1]!.id }))
    expect(statuses()).toEqual(["waitlisted", "confirmed", "waitlisted"])
    await act(async () => result.current.promote())
    expect(statuses()).toEqual(["confirmed", "confirmed", "confirmed"])
  })

  it("is one for a series that's booked as a whole", async () => {
    const { test, seriesId } = await open({ recurrence: "FREQ=WEEKLY;COUNT=3", bookedAsWhole: true })
    await test.api.book({ seriesId }, test.as("theo"))
    const sam = await page(test, "sam").show(() => hooks.useSeries(seriesId))
    expect(sam.result.current.viewer).toMatchObject({ canBook: false, canJoinWaitlist: true })
    await act(async () => sam.result.current.book({ waitlist: true }))
    await waitFor(() => expect(sam.result.current.series).toMatchObject({ seatsLeft: 0, waitlisted: 1 }))

    const { show, asked } = page(test, "maya")
    const { result } = await show(() => hooks.useAttendees({ seriesId }, { status: "waitlisted" }))
    expect(result.current.attendees).toMatchObject([{ userId: "sam", waitlistPosition: 1 }])
    asked()
    await act(async () => result.current.promote(result.current.attendees[0]!))
    expect(asked()[0]).toBe("PUT /bookings/:id/promotion")
    await waitFor(() => expect(result.current.counts?.status).toMatchObject({ confirmed: 2, waitlisted: 0 }))
  })

  it("says why nobody can be promoted by someone who's only looking", async () => {
    const { test, eventId } = await open({ showAttendees: true })
    await test.api.book({ eventId }, test.as("theo"))
    const { result } = await page(test, "theo").show(() => hooks.useAttendees({ eventId }))
    await act(async () => expect(await result.current.promote(result.current.attendees[0]!)).toBeNull())
    expect(result.current.writeError).toMatchObject({ code: "FORBIDDEN" })
  })
})

describe("rooms", () => {
  const openHalls = async (options: Parameters<typeof setup>[0] = {}) => {
    const test = setup(options) as TestApp
    const addHall = async () => (await test.api.createResource({ orgId: "acme" })).resource.id
    const [hallA, hallB] = [await addHall(), await addHall()]
    const { id: eventTypeId } = await openForBooking(test, { durationMinutes: 60, resourceIds: [hallA] })
    const camp = {
      title: "Camp",
      startTime: "2027-01-05T09:00:00Z",
      durationMinutes: 420,
      resourceIds: [hallA],
      isLocationPublic: true
    }
    await test.api.createEvent(camp, test.as("ada"))
    return { test, hallA, hallB, eventTypeId }
  }

  it("shows staff what's open in another room, books it there, and lists what each has on", async () => {
    const { test, hallA, hallB, eventTypeId } = await openHalls()
    const { show } = page(test, "maya")
    const own = await show(() => hooks.useAvailability({ eventTypeId, ...day("2027-01-05") }))
    expect(startsOf(own.result.current.slots)).toEqual(["2027-01-05T16:00:00.000Z"])
    const other = await show(() => hooks.useAvailability({ eventTypeId, resourceIds: [hallB], ...day("2027-01-05") }))
    expect(startsOf(other.result.current.slots)).toContain(ten)
    const free = await show(() => hooks.useAvailability({ resourceIds: [hallA, hallB], ...day("2027-01-05") }))
    const inHalls = await show(() =>
      hooks.useEvents({ resourceId: [hallA, hallB], from: "2027-01-05T00:00:00Z", to: "2027-01-06T00:00:00Z" })
    )
    expect(inHalls.result.current.events.map(({ title }) => title)).toEqual(["Camp"])
    const booked = await act(async () =>
      other.result.current.book({ startTime: ten, person: { name: "Kim Lee", email: "kim@client.test" } })
    )
    expect(booked?.events).toMatchObject([{ startTime: ten, resourceIds: [hallB] }])
    await settled(other)
    expect(startsOf(other.result.current.slots)).not.toContain(ten)
    await waitFor(() => expect(inHalls.result.current.events).toHaveLength(2))
    const onlyB = await show(() => hooks.useEvents({ resourceId: hallB }))
    expect(onlyB.result.current.events.map(({ id }) => id)).toEqual([booked!.events[0]!.id])
    await settled(free)
    expect(free.result.current.slots).toEqual([
      {
        startTime: "2027-01-05T00:00:00.000Z",
        endTime: "2027-01-05T09:00:00.000Z",
        eventTypeId: null,
        seatsLeft: null
      },
      { startTime: "2027-01-05T16:00:00.000Z", endTime: "2027-01-05T23:59:00.000Z", eventTypeId: null, seatsLeft: null }
    ])
  })

  it("shows what the halls have on, all of a long time at once, and keeps up with changes", async () => {
    const { test, hallA, hallB } = await openHalls({ limits: { daysPerSearch: 2 } })
    const { show, asked } = page(test, "maya")
    const time = { from: "2027-01-05T00:00:00Z", to: "2027-01-26T00:00:00Z" }
    const list = await show(() => hooks.useEvents({ mine: true }))
    asked()
    const view = await show(() => hooks.useBusyTimes({ resourceIds: [hallA, hallB], ...time }))
    // Ten days at a time, for two of them.
    expect(asked()).toEqual(["GET /busy-times", "GET /busy-times", "GET /busy-times"])
    const taken = () =>
      view.result.current.busyTimes.filter(({ reason }) => reason === "taken").map(({ title }) => title)
    expect(taken()).toEqual(["Camp"])
    const late = { title: "Epee", startTime: "2027-01-25T10:00:00Z", durationMinutes: 60, resourceIds: [hallB] }
    await act(async () => list.result.current.create({ ...late, allowConflicts: true }))
    await waitFor(() => expect(taken()).toEqual(["Camp", "Epee"]))
    const waiting = await show(() => hooks.useBusyTimes(null))
    expect(waiting.result.current).toMatchObject({ state: "idle", busyTimes: [] })
  })

  it("says for which dates a room is taken, and goes over them when a host says so", async () => {
    const { test, hallA } = await openHalls()
    const { show } = page(test, "maya")
    const list = await show(() => hooks.useEvents({ mine: true }))
    const lesson = {
      title: "Epee",
      startTime: ten,
      durationMinutes: 60,
      timeZone: "UTC",
      recurrence: "FREQ=WEEKLY;COUNT=3",
      resourceIds: [hallA]
    }
    await act(async () => expect(await list.result.current.create(lesson)).toBeNull())
    expect(list.result.current.writeError).toMatchObject({
      code: "TAKEN",
      issues: [{ message: "Another event has this resource at that time.", path: [ten, hallA] }]
    })
    const made = await act(async () => list.result.current.create({ ...lesson, allowConflicts: true }))
    expect(made?.overlaps).toMatchObject([{ resourceId: hallA, userId: null, title: "Camp" }])
    expect(list.result.current.writeError).toBeNull()
    const one = await show(() => hooks.useSeries(made!.seriesId!))
    expect(one.result.current.series?.resourceIds).toEqual([hallA])
    await act(async () => one.result.current.update({ resourceIds: [] }))
    expect(one.result.current.series?.resourceIds).toEqual([])
    await waitFor(() =>
      expect(list.result.current.events.map(({ title, resourceIds }) => [title, resourceIds.length])).toEqual([
        ["Epee", 0],
        ["Epee", 0],
        ["Epee", 0]
      ])
    )
  })
})

describe("the other hooks", () => {
  it("shows one event, and changes and cancels it", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { events } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    const { result } = await page(test, "maya").show(() => hooks.useEvent(events[0]!.id))
    await act(async () => result.current.update({ location: "Room 4" }))
    expect(result.current).toMatchObject({ event: { location: "Room 4" }, viewer: { isHost: true } })
    await act(async () => result.current.cancel({ reason: "Closed" }))
    expect(result.current.event).toMatchObject({ status: "cancelled", reason: "Closed" })
  })

  it("ignores a late creation error after a successful event type update", async () => {
    const test = setup()
    const eventType = await openForBooking(test)
    const { show, hold } = page(test, "maya")
    const { result } = await show(() => hooks.useEventTypes())
    const release = hold("POST /event-types")
    await act(async () => {
      const first = result.current.create({ title: "" })
      const updated = await result.current.update(eventType, { isPaused: true })
      release()
      expect(updated).not.toBeNull()
      expect(await first).toBeNull()
    })
    expect(result.current.writeError).toBeNull()
  })

  it("makes an event type and changes it", async () => {
    const test = setup()
    const { show } = page(test, "maya")
    const list = await show(() => hooks.useEventTypes())
    expect(list.result.current).toMatchObject({ canCreate: true, eventTypes: [] })
    const made = await act(async () => list.result.current.create({ title: "Lesson" }))
    await waitFor(() => expect(list.result.current.eventTypes).toHaveLength(1))
    const one = await show(() => hooks.useEventType(made!.eventType.id))
    await act(async () => one.result.current.update({ title: "Long lesson" }))
    expect(one.result.current).toMatchObject({ eventType: { title: "Long lesson" }, viewer: { canManage: true } })
    // Hooks that show the same thing say the same.
    expect(list.result.current.eventTypes[0]?.title).toBe("Long lesson")
    // A row in the list can be changed right there, by who may.
    const [row] = list.result.current.eventTypes
    expect(row?.viewer).toMatchObject({ canManage: true, cannotBookReason: null })
    await act(async () => list.result.current.update(row!, { isPaused: true }))
    expect(one.result.current.eventType?.isPaused).toBe(true)
    expect(list.result.current.eventTypes[0]?.viewer).toMatchObject({ canBook: false, cannotBookReason: "paused" })
    await act(async () => list.result.current.create({ title: "Trial" }))
    await waitFor(() => expect(list.result.current.eventTypes.map(({ title }) => title)).toContain("Trial"))
    expect(list.result.current.eventTypes).toHaveLength(2)
  })

  it("makes, changes and deletes someone's hours", async () => {
    const test = setup()
    const { show } = page(test, "maya")
    const list = await show(() => hooks.useSchedules())
    const hours = { name: "Evenings", timeZone: "Europe/London", hours: { MO: [["18:00", "21:00"]] } } as const
    const made = await act(async () => list.result.current.create({ ...hours, isDefault: false }))
    const { schedule } = made!
    await waitFor(() =>
      expect(list.result.current).toMatchObject({ canManage: true, schedules: [{ id: schedule.id }] })
    )
    const one = await show(() => hooks.useSchedule(schedule.id))
    await act(async () => one.result.current.update({ name: "Late" }))
    expect(one.result.current).toMatchObject({ schedule: { name: "Late" }, canManage: true })
    expect(list.result.current.schedules[0]?.name).toBe("Late")
    await act(async () => list.result.current.update(schedule, { name: "Later" }))
    expect(one.result.current.schedule?.name).toBe("Later")
    await act(async () => expect(await list.result.current.remove(schedule)).toEqual({ scheduleId: schedule.id }))
    await waitFor(() => expect(list.result.current.schedules).toEqual([]))
    await waitFor(() => expect(one.result.current).toMatchObject({ state: "error", schedule: null }))
    expect(await act(async () => one.result.current.remove())).toBeNull()
  })

  it("shows and changes a location's hours, and what's open there", async () => {
    const test = setup({
      canManageSchedules: ({ actor, userId }) => actor.userId === userId || actor.roles.includes("admin")
    }) as TestApp
    const { id: eventTypeId } = await openForBooking(test, {}, { hours: { TU: [["09:00", "17:00"]] } })
    const { show, client, asked } = page(test, "ada")
    const { schedule } = await client.scheduling.createSchedule({
      userId: null,
      name: "North Club",
      timeZone: "Europe/London",
      hours: { TU: [["10:00", "11:00"]] }
    })
    expect(schedule).toMatchObject({ userId: null, orgId: "acme" })
    const type = await show(() => hooks.useEventType(eventTypeId))
    const open = await show(() => hooks.useAvailability({ eventTypeId, ...day("2027-01-05") }))
    const one = await show(() => hooks.useSchedule(schedule.id))
    expect(one.result.current).toMatchObject({ schedule: { name: "North Club" }, canManage: true })
    await act(async () => type.result.current.update({ scheduleId: schedule.id }))
    await settled(open)
    expect(startsOf(open.result.current.slots)).toEqual([ten, "2027-01-05T10:30:00.000Z"])
    // A shorter day shows at once.
    await act(async () => one.result.current.update({ hours: { TU: [["10:30", "11:00"]] } }))
    await settled(open)
    expect(startsOf(open.result.current.slots)).toEqual(["2027-01-05T10:30:00.000Z"])
    asked()
    await act(async () => expect(await one.result.current.remove()).toBeNull())
    expect(asked()).toContain("DELETE /schedules/:id")
    expect(one.result.current.writeError).toMatchObject({ code: "CONFLICT" })
    await act(async () => type.result.current.update({ scheduleId: null }))
    await act(async () => expect(await one.result.current.remove()).toEqual({ scheduleId: schedule.id }))
  })
})

describe("someone else signing in", () => {
  it("leaves nothing of the last person, and drops the answers to them", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    await test.api.book({ eventTypeId, startTime: ten }, test.as("sam"))
    const { show, scheduling, session, hold } = page(test, "sam")
    const view = await show(() => hooks.useBookings())
    expect(view.result.current.bookings).toHaveLength(1)
    const release = hold("GET /bookings")
    act(() => void view.result.current.refresh())
    session.userId = "nina"
    act(() => scheduling.reset())
    expect(view.result.current).toMatchObject({ state: "loading", bookings: [] })
    act(release)
    await waitFor(() => expect(view.result.current.state).toBe("ready"))
    expect(view.result.current.bookings).toEqual([])
  })

  it("loads everything on screen again after a live update", async () => {
    const test = setup()
    const { id: eventTypeId } = await openForBooking(test)
    const { show, scheduling } = page(test)
    const view = await show(() => hooks.useAvailability({ eventTypeId, ...january }))
    await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
    act(() => scheduling.refresh())
    await settled(view)
    expect(startsOf(view.result.current.slots)).not.toContain(ten)
  })
})

describe("an app with its own schemas", () => {
  it("types what goes in and what comes back", async () => {
    const test = setup({
      metadata: { event: z.object({ level: z.string() }), eventType: z.object({ color: z.string() }) },
      additionalFields: z.object({ topic: z.string(), seats: z.number().default(1) })
    })
    const own = createSchedulingRepository<typeof test.app>().views
    const { id: eventTypeId } = await openForBooking(
      { as: test.as, api: test.api as never },
      { metadata: { color: "red" } as never }
    )
    const { result } = await page(test).show(() => own.useAvailability({ eventTypeId, ...january }))
    const { book } = result.current
    const booked = await act(async () => book({ startTime: ten, ...visitor, additionalFields: { topic: "Epee" } }))
    expect(booked?.booking.additionalFields).toEqual({ topic: "Epee", seats: 1 })

    type Hooks = typeof own
    type Booked = NonNullable<ReturnType<Hooks["useBooking"]>["booking"]>
    expectTypeOf<Booked["additionalFields"]>().toEqualTypeOf<{ topic: string; seats: number } | null>()
    expectTypeOf<Booked["createdAt"]>().toEqualTypeOf<string>()
    type Listed = ReturnType<Hooks["useEvents"]>["events"][number]
    expectTypeOf<Listed["metadata"]>().toEqualTypeOf<{ level: string } | null>()
    expectTypeOf<Listed["viewer"]["isHost"]>().toEqualTypeOf<boolean>()
    type Typed = NonNullable<ReturnType<Hooks["useEventType"]>["eventType"]>
    expectTypeOf<Typed["metadata"]>().toEqualTypeOf<{ color: string }>()
    type Filter = NonNullable<NonNullable<Parameters<Hooks["useEvents"]>[0]>["metadata"]>
    expectTypeOf<Filter["level"]>().toEqualTypeOf<string | readonly string[] | undefined>()
    type Plain = NonNullable<ReturnType<(typeof hooks)["useBooking"]>["booking"]>
    expectTypeOf<Plain["additionalFields"]>().toEqualTypeOf<null>()

    const ofTwo = own.useAvailability<string[]>
    const mistakes = (twoTypes: { current: ReturnType<typeof ofTwo> }) => [
      // @ts-expect-error The schema needs a topic.
      result.current.book({ startTime: ten, additionalFields: {} }),
      // @ts-expect-error A slot needs its time.
      result.current.book({ additionalFields: { topic: "Epee" } }),
      // @ts-expect-error With a list, it says which one was picked.
      twoTypes.current.book({ startTime: ten, additionalFields: { topic: "" } }),
      // @ts-expect-error A filter compares what the schema has.
      own.useEvents({ metadata: { color: "red" } }),
      // @ts-expect-error This app keeps nothing with its bookings.
      hooks.useBooking(null).update({ additionalFields: { topic: "Epee" } })
    ]
    expect(mistakes).toBeTypeOf("function")
  })
})
