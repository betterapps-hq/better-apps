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

/** Dates of a series, or one event without any. */
type About = { seriesId: string | undefined; eventIds: readonly string[]; isWhole: boolean }

/** Looks at one date, and in a series as a whole also at a stretch of time, as its host or as the app itself. */
export async function checkStatuses(test: TestApp, random: Chance, about: About): Promise<void> {
  await checkAgainstDates(test, random, about)
  const { api, as } = test
  const { seriesId, eventIds, isWhole } = about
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
    const which = `Bookings ${JSON.stringify({ ...input, status, isHost })}`
    const found = await list({ ...input, status, limit: 100 })
    compare(
      which,
      found.bookings.map(({ booking }) => booking.id),
      wanted
    )
    const page = await list({ ...input, status, limit: 1 })
    compare(
      `${which}, the first one`,
      page.bookings.map(({ booking }) => booking.id),
      wanted.slice(0, 1)
    )
  }
}

/**
 * A list that isn't about one date looks for what's asked in other places first, such as a search in the bookings. So it
 * has to have the same as the lists of each date together, which go through everyone.
 */
async function checkAgainstDates({ api, as }: TestApp, random: Chance, { seriesId, eventIds }: About): Promise<void> {
  if (random.isLikely(0.7)) {
    return
  }
  const isHost = random.isLikely(0.4)
  const ids = async (input: object) => {
    const asked = { ...input, limit: 100 }
    const { bookings } = await (isHost
      ? api.listBookings(asked, as("maya"))
      : api.listBookings({ ...asked, orgId: "acme" }))
    return bookings.map(({ booking }) => booking.id)
  }
  const now = Date.now()
  const day = 24 * 60 * 60_000
  const input = {
    from: new Date(now - random.pick([0, 3, 60]) * day),
    ...(random.isLikely(0.3) ? { to: new Date(now + 5 * day) } : {}),
    ...(random.isLikely(0.8) ? { status: random.isLikely(0.6) ? [random.pick(all)] : random.some(all, 4) } : {}),
    ...(random.isLikely(0.3) ? { search: random.pick(["a", "1", "client", "nobody"]) } : {}),
    ...(random.isLikely(0.2) ? { hasEventType: random.isLikely(0.5) } : {})
  }
  const named = random.isLikely(0.5) && seriesId ? { seriesId } : {}
  const ofEach = await Promise.all(eventIds.map(async (eventId) => ids({ ...input, eventId })))
  compare(
    `Bookings ${JSON.stringify({ ...input, ...named, isHost })}, next to those of each date`,
    (await ids({ ...input, ...named })).sort(),
    [...new Set(ofEach.flat())].sort()
  )
}
