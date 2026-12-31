import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { createTickets } from "./tickets"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it("lets a tab in once, with what its ticket allows", () => {
  const tickets = createTickets<{ canWrite: boolean }>()
  const [writer, reader] = [tickets.give({ canWrite: true }), tickets.give({ canWrite: false })]
  expect(tickets.take(reader)).toEqual({ canWrite: false })
  expect(tickets.take(writer)).toEqual({ canWrite: true })
  expect(tickets.take(writer)).toBeNull()
})

it("lets nobody in without a ticket, or with a made-up one", () => {
  const tickets = createTickets<string>()
  tickets.give("pass")
  expect(tickets.take(null)).toBeNull()
  expect(tickets.take("made-up")).toBeNull()
})

it("stops taking a ticket after a minute", () => {
  const tickets = createTickets<string>()
  const [first, second] = [tickets.give("first"), tickets.give("second")]
  vi.advanceTimersByTime(59_999)
  expect(tickets.take(first)).toBe("first")
  vi.advanceTimersByTime(1)
  expect(tickets.take(second)).toBeNull()
})
