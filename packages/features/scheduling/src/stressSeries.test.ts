// Random series: classes that are moved, changed, ended sooner or later and cancelled, all of them or one date alone,
// while people sign up and leave. Everything is checked against a second calculation that shares no code with this one.
import { describe, expect, it, vi } from "vite-plus/test"
import { colleagues, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { dateAt } from "../test/model.js"
import { chance, compare, places } from "../test/random.js"
import {
  exists,
  isMoved,
  Refused,
  seriesModel,
  type ModelChange,
  type ModelDate,
  type ModelEnd
} from "../test/seriesModel.js"
import { checkStatuses } from "../test/statuses.js"
import { SchedulingError } from "./errors.js"

stopTheClock()

const day = 24 * 60
const team = colleagues.map(({ id }) => id)
const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const
const limits = { daysPlannedAhead: 24, datesPerSeries: 16 }

/** Days are counted from 1 January 1970, which was a Thursday. */
const weekdayOf = (date: number) => (((date + 4) % 7) + 7) % 7
const mondayBefore = (date: number) => date - ((weekdayOf(date) + 6) % 7)
const textOf = (date: number) => new Date(date * day * 60_000).toISOString().slice(0, 10)
const twoDigits = (value: number) => String(value).padStart(2, "0")
const localText = (date: number, time: number) =>
  `${textOf(date)}T${twoDigits(Math.floor(time / 60))}:${twoDigits(time % 60)}`
/** The end of a rule, as text. */
function endText(end: ModelEnd): string {
  if (end === null) {
    return ""
  }
  return "count" in end ? `;COUNT=${end.count}` : `;UNTIL=${textOf(end.last).replaceAll("-", "")}`
}
const instant = (minutes: number) => new Date(minutes * 60_000)

/** What a call returns, or the code it's refused with. */
async function outcome<Result>(call: Promise<Result>): Promise<{ result: Result | null; code: string }> {
  return call.then(
    (result) => ({ result, code: "ok" }),
    (error: unknown) => {
      if (error instanceof SchedulingError) {
        return { result: null, code: error.code }
      }
      throw error
    }
  )
}

function expected<Result>(work: () => Result): { result: Result | null; code: string } {
  try {
    return { result: work(), code: "ok" }
  } catch (error) {
    if (error instanceof Refused) {
      return { result: null, code: error.code }
    }
    throw error
  }
}

type Change = ReturnType<ReturnType<typeof seriesModel>["update"]>

/** Which dates a host is in twice at once because of a change, in no order. */
function overlapsOf(dates: readonly ModelDate[], { moved, joined, added }: Change): string[] {
  const isNew = (date: ModelDate, userId: string) =>
    moved.includes(date) || added.includes(date) || (joined.get(date) ?? []).includes(userId)
  const on = dates.filter(({ isOn }) => isOn)
  return on.flatMap((one, index) =>
    on
      .slice(index + 1)
      .filter((other) => one.start < other.start + other.length && other.start < one.start + one.length)
      .flatMap((other) =>
        one.hosts
          .filter((userId) => other.hosts.includes(userId) && (isNew(one, userId) || isNew(other, userId)))
          .map((userId) => `${[one.id, other.id].sort().join(" ")} ${userId}`)
      )
  )
}

async function tryOut(seed: number, counts: Record<string, number>) {
  const random = chance(seed)
  // Of its own, so what people and hosts do for a seed stays the same.
  const looking = chance(seed + 500_000)
  const { near, timeZones } = random.pick(places)
  const began = Date.parse(`${near}:00.000Z`)
  vi.setSystemTime(began)
  const count = (name: string) => void (counts[name] = (counts[name] ?? 0) + 1)
  const test = setup({ limits }, { people: colleagues }) as TestApp
  const { api } = test
  const ada = test.as("ada")
  const now = () => Math.floor(Date.now() / 60_000)

  // What repeats, and from when on.
  const timeZone: string = random.pick(timeZones)
  const time = random.pick([0, 30, 90, 120, 150, 540, 1080, 1410])
  const frequency = random.pick(["DAILY", "WEEKLY", "WEEKLY", "WEEKLY", "MONTHLY"] as const)
  const interval = random.pick([1, 1, 2, 3])
  let first = dateAt(timeZone, now()) + 1 + random.below(4)
  while (!exists(timeZone, first, time)) {
    first += 1
  }
  const days = random.some(weekdays, 3)
  const isListed = frequency === "WEEKLY" && random.isLikely(0.7)
  const isOnDay = (date: number) => {
    if (frequency === "DAILY") {
      return (date - first) % interval === 0
    }
    if (frequency === "WEEKLY") {
      const weeks = (mondayBefore(date) - mondayBefore(first)) / 7
      return weeks % interval === 0 && (isListed ? days.includes(weekdays[weekdayOf(date)]!) : (date - first) % 7 === 0)
    }
    const [one, other] = [date, first].map((some) => new Date(some * day * 60_000))
    const months = (one!.getUTCFullYear() - other!.getUTCFullYear()) * 12 + one!.getUTCMonth() - other!.getUTCMonth()
    return months % interval === 0 && one!.getUTCDate() === other!.getUTCDate()
  }
  const wantedEnd = random.pick([
    null,
    { count: 1 + random.below(9) },
    { last: first + 10 + random.below(20) }
  ] as const)
  const rule = `FREQ=${frequency};INTERVAL=${interval}${isListed ? `;BYDAY=${days.join(",")}` : ""}`
  const shared = {
    title: "Epee",
    location: random.pick([null, "Hall 1"]),
    length: random.pick([45, 90, 600]),
    hosts: random.some(team, 2)
  }
  const hosts = (userIds: readonly string[]) => userIds.map((userId) => ({ userId }))
  // The first date has to be one of its days.
  while (!isOnDay(first) || !exists(timeZone, first, time)) {
    first += 1
  }
  const model = expected(() =>
    seriesModel(shared, { isOnDay, first, time, timeZone, end: wantedEnd }, limits, () => Date.now())
  ).result
  const made = await outcome(
    api.createEvent(
      {
        title: shared.title,
        location: shared.location,
        durationMinutes: shared.length,
        hosts: hosts(shared.hosts),
        startTime: localText(first, time),
        timeZone,
        recurrence: `${rule}${endText(wantedEnd)}`,
        isPublic: true
      },
      ada
    )
  )
  compare(`seed ${seed}: whether it can be made`, [made.code], [model ? "ok" : "INVALID_INPUT"])
  count(`make ${made.code}`)
  if (!model || !made.result?.seriesId) {
    return
  }
  if (frequency === "MONTHLY") {
    model.keepDays()
  }
  const { seriesId } = made.result
  let { recurrence } = (await api.getSeries({ seriesId }, ada)).series
  let people = 0
  const bookings: { id: string; key: string; name: string }[] = []

  /** Compares every date with the model's, and takes the ids of those that are new. */
  const look = async (about: string) => {
    const { events } = await api.listEvents(
      { seriesId, from: new Date(0), limit: 100, status: ["scheduled", "cancelled"] },
      ada
    )
    const known = new Set(model.dates().map(({ id }) => id))
    const fresh = events.filter(({ id }) => !known.has(id))
    for (const date of model.dates().filter(({ id }) => id === "")) {
      const start = instant(date.start).getTime()
      const index = fresh.findIndex((event) => event.startTime.getTime() === start)
      date.id = index === -1 ? "missing" : fresh.splice(index, 1)[0]!.id
    }
    const inOrder = <Row extends { id: string; start: string }>(rows: Row[]) =>
      rows.sort((a, b) => (a.start + a.id < b.start + b.id ? -1 : 1))
    compare(
      `${about}: dates`,
      inOrder(
        events.map((event) => ({
          id: event.id,
          start: event.startTime.toISOString(),
          end: event.endTime.toISOString(),
          planned: event.originalStartTime?.toISOString(),
          isOn: event.status === "scheduled",
          title: event.title,
          location: event.location,
          hosts: event.hosts.map(({ userId }) => userId).sort(),
          coming: event.status === "scheduled" ? event.coming : 0
        }))
      ),
      inOrder(
        model.dates().map((date) => ({
          id: date.id,
          start: instant(date.start).toISOString(),
          end: instant(date.start + date.length).toISOString(),
          planned: instant(date.planned).toISOString(),
          isOn: date.isOn,
          title: date.title,
          location: date.location,
          hosts: [...date.hosts].sort(),
          coming: date.isOn ? date.people.size : 0
        }))
      )
    )
    const eventIds = events.map(({ id }) => id)
    if (eventIds.length > 0) {
      await checkStatuses(test, looking, { seriesId, eventIds, isWhole: false })
    }
  }
  await look(`seed ${seed}, at first`)

  for (let step = 0; step < 16; step += 1) {
    vi.setSystemTime(Date.now() + 1000 + random.pick([0, 0, 3, 20, 50, 200]) * 3_600_000)
    const isDelivered = random.isLikely(0.7)
    if (isDelivered) {
      await test.app.deliverEvents()
      model.extend()
      await look(`seed ${seed}, step ${step}, messages`)
    }
    const action = random.pick(["change", "change", "move", "move", "end", "cancel", "date", "date", "book", "leave"])
    const about = `seed ${seed}, step ${step}, ${action}`
    const ahead = model.dates().filter(model.isAhead)
    const some = ahead.length > 0 ? random.pick(ahead) : null
    const from = random.isLikely(0.5) && some ? { from: some.id } : {}
    const fromEvent = "from" in from ? { fromEventId: from.from } : {}

    if (action === "change" || action === "move" || action === "end") {
      const change: ModelChange = { ...from }
      if (action === "change" || random.isLikely(0.2)) {
        Object.assign(
          change,
          random.pick([
            { title: random.pick(["Epee", "Foil", "Sabre"]) },
            { location: random.pick([null, "Hall 1", "Hall 2"]) },
            { length: random.pick([45, 90, 600, 1500]) },
            { hosts: random.some(team, 2) }
          ])
        )
      }
      if (action === "move") {
        const zone: string = random.isLikely(0.2) ? random.pick(timeZones) : model.rule.timeZone
        const near = some?.day ?? model.today() + 3
        change.to = {
          day: near + random.pick([-2, -1, 0, 0, 1, 2, 7]),
          time: random.isLikely(0.4) ? model.rule.time : random.pick([0, 90, 150, 600, 1140])
        }
        if (zone !== model.rule.timeZone) {
          change.timeZone = zone
        }
      }
      if (action === "end" || random.isLikely(0.1)) {
        change.end = random.pick([
          null,
          { count: 1 + random.below(14) },
          { last: model.today() - 2 + random.below(40) },
          { last: model.today() + random.below(200) }
        ])
      }
      const { to, length, end, hosts: hostIds, from: _from, ...plain } = change
      const wanted = expected(() => model.update(change))
      const real = await outcome(
        api.updateSeries(
          {
            seriesId,
            ...fromEvent,
            ...plain,
            ...(to && { startTime: localText(to.day, to.time) }),
            ...(length && { durationMinutes: length }),
            ...(hostIds && { hosts: hosts(hostIds) }),
            ...(end !== undefined && {
              recurrence: `${recurrence.replace(/;(?:COUNT|UNTIL)=\w+/, "")}${endText(end)}`
            })
          },
          ada
        )
      )
      compare(`${about}: answer to ${JSON.stringify(change)}`, [real.code], [wanted.code])
      count(`${action} ${real.code}`)
      if (real.result && wanted.result) {
        recurrence = real.result.series.recurrence
        await look(`${about} ${JSON.stringify(change)}`)
        const pairs = real.result.overlaps.map(
          ({ eventId, forEventId, userId }) => `${[eventId, forEventId].sort().join(" ")} ${userId}`
        )
        compare(`${about}: overlaps`, [...new Set(pairs)].sort(), overlapsOf(model.dates(), wanted.result).sort())
        count(pairs.length > 0 ? "overlaps" : "no overlaps")
      }
    } else if (action === "cancel" && random.isLikely(0.4)) {
      const wanted = expected(() => model.cancel(from.from))
      const real = await outcome(api.cancelSeries({ seriesId, ...fromEvent }, ada))
      compare(`${about}: answer`, [real.code], [wanted.code])
      count(`cancel ${real.code}`)
      recurrence = real.result?.series.recurrence ?? recurrence
    } else if (action === "date" && some) {
      const kind = random.pick(["title", "location", "length", "hosts", "start", "start", "cancel"] as const)
      if (!some.isOn) {
        await api.updateEvent({ eventId: some.id, status: "scheduled" }, ada)
        some.isOn = true
        count("date back")
      } else if (kind === "cancel") {
        await api.cancelEvent({ eventId: some.id }, ada)
        some.isOn = false
      } else if (kind === "start") {
        const start = Math.max(now() + 5, some.start + random.pick([-2 * day, -60, 60, 200, 3 * day]))
        await api.updateEvent({ eventId: some.id, startTime: instant(start) }, ada)
        if (start !== some.start) {
          some.own.add("length")
        }
        some.start = start
        count(isMoved(some) ? "date moved" : "date moved back")
      } else {
        const value = {
          title: random.pick(["Epee", "Foil"]),
          location: random.pick([null, "Hall 3"]),
          length: random.pick([45, 60]),
          hosts: random.some(team, 2)
        }[kind]
        const isOther =
          kind === "hosts"
            ? [...(value as string[])].sort().join() !== [...some.hosts].sort().join()
            : value !== some[kind]
        await api.updateEvent(
          {
            eventId: some.id,
            ...(kind === "hosts"
              ? { hosts: hosts(value as string[]) }
              : { [kind === "length" ? "durationMinutes" : kind]: value })
          },
          ada
        )
        Object.assign(some, { [kind]: value })
        if (isOther) {
          some.own.add(kind)
        }
      }
      count("date")
    } else if (action === "book") {
      const name = `P${(people += 1)}`
      const isOne = random.isLikely(0.4) && some !== null
      const who = { name, email: `${name}@client.test` }
      const real = await outcome(api.book(isOne ? { eventId: some.id, ...who } : { seriesId, ...who }, guest))
      const joined = (isOne ? [some] : ahead).filter(({ isOn }) => isOn)
      compare(`${about}: whether it's open`, [real.code !== "ok"], [joined.length === 0])
      count(`book ${real.code}`)
      if (real.result) {
        joined.forEach((date) => date.people.add(name))
        bookings.push({ id: real.result.booking.id, key: real.result.key ?? "", name })
      }
    } else if (action === "leave" && bookings.length > 0) {
      const { id: bookingId, key, name } = random.pick(bookings)
      const theirs = ahead.filter((date) => date.isOn && date.people.has(name))
      const only = random.isLikely(0.4) && theirs.length > 0 ? random.pick(theirs) : null
      const real = await outcome(
        only
          ? api.cancelBookingEvent({ bookingId, key, eventId: only.id }, guest)
          : api.cancelBooking({ bookingId, key }, guest)
      )
      count(`leave ${real.code}`)
      if (real.result) {
        const left = only ? [only] : ahead.filter((date) => date.people.has(name))
        left.forEach((date) => date.people.delete(name))
      }
    }
    await look(about)
    const all = new Set(model.dates().map(({ id }) => id))
    checkEverything(test, { all, over: all })
  }
  // Everything that goes out later gets there, and leaves things as they are.
  for (let run = 0; run < 5; run += 1) {
    await test.app.deliverEvents()
  }
  model.extend()
  await look(`seed ${seed}, at last`)
  compare(`seed ${seed}: errors`, test.errors, [])
}

describe("random series", () => {
  // `SEEDS=500 FIRST=1000 vp test run src/stressSeries.test.ts` tries others.
  const [firstSeed, seeds] = [Number(process.env["FIRST"] ?? 1), Number(process.env["SEEDS"] ?? 30)]

  it("have the dates, people and overlaps that a second calculation says", async () => {
    const counts: Record<string, number> = {}
    const failures: string[] = []
    for (let seed = firstSeed; seed < firstSeed + seeds; seed += 1) {
      try {
        await tryOut(seed, counts)
      } catch (error) {
        const { message, issues, actual } = error as Error & { issues?: unknown; actual?: unknown }
        failures.push(`seed ${seed}: ${message} ${JSON.stringify(issues ?? actual ?? "")}`)
      }
    }
    if (process.env["COUNTS"]) {
      console.warn(JSON.stringify(counts))
    }
    expect(failures).toEqual([])
    // Enough of each has to happen for this to say anything.
    const usual = ["change ok", "move ok", "end ok", "cancel ok", "date moved", "date back", "book ok", "leave ok"]
    expect(usual.filter((name) => (counts[name] ?? 0) < seeds / 10)).toEqual([])
  }, 600_000)
})
