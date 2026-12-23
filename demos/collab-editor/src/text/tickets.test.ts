import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test"
import { createTickets } from "./tickets"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it("lets a page in once", () => {
  const tickets = createTickets()
  const ticket = tickets.give()
  expect(tickets.take(ticket)).toBe(true)
  expect(tickets.take(ticket)).toBe(false)
})

it("lets nobody in without a ticket, or with a made-up one", () => {
  const tickets = createTickets()
  tickets.give()
  expect(tickets.take(null)).toBe(false)
  expect(tickets.take("made-up")).toBe(false)
})

it("stops taking a ticket after a minute", () => {
  const tickets = createTickets()
  const [first, second] = [tickets.give(), tickets.give()]
  vi.advanceTimersByTime(59_999)
  expect(tickets.take(first)).toBe(true)
  vi.advanceTimersByTime(1)
  expect(tickets.take(second)).toBe(false)
})
