// The bookings that a list has for a status are those that are left of all of them when the others are taken out.
import type { BookingStatus } from "../src/index.js"
import type { TestApp } from "./app.js"
import { compare, type Chance } from "./random.js"

const all: readonly BookingStatus[] = [
  "confirmed",
  "offered",
  "pending",
  "waitlisted",
  "invited",
  "declined",
  "cancelled"
]

/** Looks at one date, and in a series as a whole also at a stretch of time, as its host or as the app itself. */
export async function checkStatuses(
  { api, as }: TestApp,
  random: Chance,
  { seriesId, eventIds, isWhole }: { seriesId: string; eventIds: readonly string[]; isWhole: boolean }
): Promise<void> {
  if (random.isLikely(0.6)) {
    return
  }
  // Who hosts a date can change in a series that people book by the date.
  const isHost = isWhole && random.isLikely(0.5)
  const list = async (input: object) =>
    isHost ? api.listBookings(input, as("maya")) : api.listBookings({ ...input, orgId: "acme" })
  const now = Date.now()
  const day = 24 * 60 * 60_000
  const [from, to] = [new Date(now - 60 * day), random.pick([undefined, new Date(now), new Date(now + 5 * day)])]
  const eventId = random.pick(eventIds)
  const direction = random.pick(["asc", "desc"] as const)
  const stretch = random.pick([{ from }, { from, to }, {}])
  const inputs = [{ eventId, from, direction }, ...(isWhole ? [{ seriesId, direction, ...stretch }] : [])]
  for (const input of inputs) {
    const { bookings } = await list({ ...input, limit: 100 })
    const status = random.isLikely(0.6) ? [random.pick(all)] : random.some(all, 4)
    const wanted = bookings
      .filter(({ booking, events }) =>
        status.includes(isWhole ? booking.status : events.find(({ id }) => id === eventId)!.status)
      )
      .map(({ booking }) => booking.id)
    const about = `Bookings ${JSON.stringify({ ...input, status, isHost })}`
    const found = await list({ ...input, status, limit: 100 })
    compare(
      about,
      found.bookings.map(({ booking }) => booking.id),
      wanted
    )
    const page = await list({ ...input, status, limit: 1 })
    compare(
      `${about}, the first one`,
      page.bookings.map(({ booking }) => booking.id),
      wanted.slice(0, 1)
    )
  }
}
