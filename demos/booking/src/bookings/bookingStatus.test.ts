import { describe, expect, it } from "vite-plus/test"
import type { BookingEvent } from "../lib/scheduling"
import { myStatus } from "../myBookings/myStatus"
import { bookingStatus } from "./bookingStatus"

const now = new Date("2027-01-11T12:00:00Z")
const [ahead, over] = ["2027-01-12T10:00:00.000Z", "2027-01-10T10:00:00.000Z"]
const request = { answer: "maybe", comment: null, proposedTime: null } as unknown as BookingEvent["rescheduleRequest"]

/** The parts of a booked date that its status comes from. */
const date = (parts: Partial<BookingEvent> = {}) =>
  ({
    status: "confirmed",
    endTime: ahead,
    attended: null,
    answer: null,
    rescheduleRequest: null,
    waitlistPosition: null,
    hosts: [{ userId: "ada", name: "Ada Lovelace" }],
    ...parts
  }) as BookingEvent

const cases: [name: string, parts: Partial<BookingEvent>, forHosts: string, forGuest: string][] = [
  ["a date that’s on", {}, "Confirmed", "Booked"],
  ["a request", { status: "pending" }, "To confirm", "Waiting for Ada"],
  ["a place in line", { status: "waitlisted", waitlistPosition: 4 }, "On the waitlist", "Waitlist, number 4"],
  ["a seat on offer", { status: "offered" }, "Offered a seat", "A seat is held for you"],
  ["a host’s question to move", { rescheduleRequest: request }, "Asked to move", "Ada asked to move"],
  ["a date they miss", { answer: "no" }, "Confirmed", "You can’t make it"],
  ["a date that’s over", { endTime: over }, "Over", "Done"],
  ["one they came to", { endTime: over, attended: true }, "Came", "Done"],
  ["one they missed", { endTime: over, attended: false }, "Didn’t come", "Done"],
  // What happened to it stays, also once its time has passed.
  ["a cancelled one", { endTime: over, status: "cancelled" }, "Cancelled", "Cancelled"],
  ["a declined one", { endTime: over, status: "declined" }, "Declined", "Declined"]
]

describe("a booked date’s status", () => {
  it.each(cases)("has words for %s", (_name, parts, forHosts, forGuest) => {
    expect(bookingStatus(date(parts), now).label).toBe(forHosts)
    expect(myStatus(date(parts), now).label).toBe(forGuest)
  })
})
