// Random series that are moved, changed, ended sooner or later and cancelled, all of them or one date alone,
// while people sign up and leave. Everything is checked against a second calculation that shares no code with this one.
import { describe, expect, it, vi } from "vite-plus/test"
import { colleagues, everyDay, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { dateAt } from "../test/model.js"
import { chance, compare, places, seedsFor } from "../test/random.js"
import {
  exists,
  isMoved,
  Refused,
  seriesModel,
  type ModelChange,
  type ModelClash,
  type ModelDate,
  type ModelEnd,
  type RoomsOn
} from "../test/seriesModel.js"
import { checkStatuses } from "../test/statuses.js"
import { SchedulingError } from "./errors.js"
import type { Overlap } from "./records.js"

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
  const inRooms = chance(seed + 700_000)
  const onHolidays = chance(seed + 900_000)
  const { near, timeZones } = random.pick(places)
  const began = Date.parse(`${near}:00.000Z`)
  vi.setSystemTime(began)
  const count = (name: string) => void (counts[name] = (counts[name] ?? 0) + 1)
  const test = setup({ limits }, { people: colleagues }) as TestApp
  const { api } = test
  const ada = test.as("ada")
  const now = () => Math.floor(Date.now() / 60_000)

  // One hall is always open, and the other from five in the morning until half past eleven at night.
  const { schedule } = await api.createSchedule({
    userId: null,
    orgId: "acme",
    name: "Club",
    timeZone: "UTC",
    hours: everyDay(["05:00", "23:30"])
  })
  const halls = [
    (await api.createResource({ orgId: "acme" })).resource.id,
    (await api.createResource({ orgId: "acme", scheduleId: schedule.id })).resource.id
  ]
  const isClosed = (hall: string, start: number, length: number) =>
    hall === halls[1] && (start % day < 300 || (start % day) + length > 1410)
  const someHalls = () => (inRooms.isLikely(0.3) ? [] : inRooms.some(halls, 2).sort())
  const pairsOf = (clashes: readonly ModelClash[]) =>
    [...new Set(clashes.map(({ date, other, room }) => `${[date.id, other.id].sort().join(" ")} ${room}`))].sort()
  /** What an answer says is in the way in each hall, in no order. */
  const hallsIn = (overlaps: readonly Overlap[]) =>
    [
      ...new Set(
        overlaps.flatMap(({ eventId, forEventId, resourceId }) =>
          resourceId ? [`${[eventId ?? "closed", forEventId].sort().join(" ")} ${resourceId}`] : []
        )
      )
    ].sort()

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
    hosts: random.some(team, 2),
    rooms: someHalls()
  }
  const hosts = (userIds: readonly string[]) => userIds.map((userId) => ({ userId }))
  // The first date has to be one of its days.
  while (!isOnDay(first) || !exists(timeZone, first, time)) {
    first += 1
  }
  // Some are days it would have, now and then the first one, and the others only once it moves.
  const itsDays = Array.from({ length: 120 }, (_, index) => first + index).filter(isOnDay)
  const holidays = onHolidays.isLikely(0.4)
    ? []
    : [
        ...onHolidays.some(itsDays.slice(onHolidays.isLikely(0.05) ? 0 : 1, 14), 4),
        ...Array.from({ length: onHolidays.below(8) }, () => first - 5 + onHolidays.below(100))
      ].filter((date) => date !== first || itsDays.length < 2 || onHolidays.isLikely(0.1))
  const isOut = (date: number) => holidays.includes(date)
  /** Other halls on a few of some days, and now and then on a day after one, which is mostly nobody's. */
  const hallsOn = (days: readonly number[]): RoomsOn =>
    new Map(
      (inRooms.isLikely(0.7) ? inRooms.some(days, 3) : []).map((date) => [
        date + Number(inRooms.isLikely(0.05)),
        someHalls()
      ])
    )
  const byDate = (halls: RoomsOn) =>
    halls.size > 0
      ? { resourcesByDate: [...halls].map(([date, ids]) => ({ date: textOf(date), resourceIds: ids })) }
      : {}
  const roomsOn = hallsOn(itsDays.filter((date) => !isOut(date)).slice(0, 5))
  const model = expected(() =>
    seriesModel(
      shared,
      { isOnDay, isOut, first, time, timeZone, end: wantedEnd, roomsOn },
      limits,
      () => Date.now(),
      isClosed
    )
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
        excludedDates: holidays.map(textOf),
        isPublic: true,
        resourceIds: shared.rooms,
        ...byDate(roomsOn),
        allowConflicts: true
      },
      ada
    )
  )
  compare(`seed ${seed}: whether it can be made`, [made.code], [model ? "ok" : "INVALID_INPUT"])
  count(`make ${made.code}`)
  count(itsDays.some((date) => isOut(date)) ? "days left out" : "no days left out")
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
          rooms: event.resourceIds,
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
          rooms: date.rooms,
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
  const atFirst = model.clashesOf(new Map(model.dates().map((date) => [date, date.rooms])))
  compare(`seed ${seed}: halls in use at first`, hallsIn(made.result.overlaps), pairsOf(atFirst))

  /** Changes one date alone. Its halls have to be free for that, unless whoever does it says otherwise. */
  const changeOne = async (about: string, date: ModelDate, input: object, apply: () => readonly string[]) => {
    const undo = model.save()
    const clashes = model.clashesOf(new Map([[date, apply()]]))
    const allowConflicts = inRooms.isLikely(0.5)
    const isRefused = clashes.length > 0 && !allowConflicts
    const real = await outcome(api.updateEvent({ eventId: date.id, allowConflicts, ...input }, ada))
    compare(
      `${about}: whether its halls are free for ${JSON.stringify(input)}`,
      [real.code],
      [isRefused ? "TAKEN" : "ok"]
    )
    count(`hall of one ${clashes.length > 0 ? "taken" : "free"} ${real.code}`)
    if (isRefused) {
      undo()
    } else {
      compare(`${about}: halls in use`, hallsIn(real.result?.overlaps ?? []), pairsOf(clashes))
    }
  }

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

    // Something else in one of the halls.
    if (inRooms.isLikely(0.7)) {
      const start = now() + 60 + inRooms.below(20 * day)
      const [length, rooms] = [inRooms.pick([240, 600, 1200]), inRooms.some(halls, 2).sort()]
      const isTaken = [...model.others, ...model.dates().filter(({ isOn }) => isOn)].some(
        (other) =>
          other.rooms.some((hall) => rooms.includes(hall)) &&
          start < other.start + other.length &&
          other.start < start + length
      )
      const isOpen = !isTaken && !rooms.some((hall) => isClosed(hall, start, length))
      const real = await outcome(
        api.createEvent(
          { title: "Social", startTime: instant(start), durationMinutes: length, resourceIds: rooms },
          test.as("priya")
        )
      )
      compare(`${about}: whether something else can be there`, [real.code], [isOpen ? "ok" : "TAKEN"])
      if (real.result) {
        model.others.push({ id: real.result.event.id, start, length, rooms })
      }
      count(`something else ${real.code}`)
    }

    if (action === "change" || action === "move" || action === "end") {
      const change: ModelChange = { ...from }
      if (inRooms.isLikely(0.3)) {
        change.rooms = someHalls()
      }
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
      if (inRooms.isLikely(0.3)) {
        // The days that its dates have after this.
        const asBefore = model.save()
        expected(() => model.update(change))
        const days = [
          ...new Set(
            model
              .dates()
              .filter(model.isAhead)
              .map((date) => date.day)
          )
        ]
        asBefore()
        change.roomsOn = hallsOn(days)
        count("halls by date")
      }
      const { to, length, end, hosts: hostIds, rooms, from: _from, roomsOn: picked = new Map(), ...plain } = change
      const undo = model.save()
      const allowConflicts = inRooms.isLikely(0.4)
      let wanted = expected(() => model.update(change))
      if (!allowConflicts && wanted.result && wanted.result.clashes.length > 0) {
        wanted = { result: null, code: "TAKEN" }
      }
      if (!wanted.result) {
        undo()
      }
      const real = await outcome(
        api.updateSeries(
          {
            seriesId,
            ...fromEvent,
            ...plain,
            ...(to && { startTime: localText(to.day, to.time) }),
            ...(length && { durationMinutes: length }),
            ...(hostIds && { hosts: hosts(hostIds) }),
            ...(rooms && { resourceIds: rooms }),
            ...byDate(picked),
            allowConflicts,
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
        const pairs = real.result.overlaps.flatMap(({ eventId, forEventId, userId }) =>
          userId ? [`${[eventId, forEventId].sort().join(" ")} ${userId}`] : []
        )
        const inHalls = hallsIn(real.result.overlaps)
        compare(`${about}: halls in use ${JSON.stringify(change)}`, inHalls, pairsOf(wanted.result.clashes))
        count(inHalls.length > 0 ? "halls in use" : "halls free")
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
      if (inRooms.isLikely(0.5) && some.isOn) {
        const rooms = someHalls()
        await changeOne(about, some, { resourceIds: rooms }, () => {
          const fresh = rooms.filter((hall) => !some.rooms.includes(hall))
          if (rooms.join() !== some.rooms.join()) {
            some.own.add("rooms")
          }
          some.rooms = rooms
          return fresh
        })
      } else if (!some.isOn) {
        await changeOne(about, some, { status: "scheduled" }, () => {
          some.isOn = true
          return some.rooms
        })
        count("date back")
      } else if (kind === "cancel") {
        await api.cancelEvent({ eventId: some.id }, ada)
        some.isOn = false
      } else if (kind === "start") {
        const start = Math.max(now() + 5, some.start + random.pick([-2 * day, -60, 60, 200, 3 * day]))
        await changeOne(about, some, { startTime: instant(start) }, () => {
          const isElsewhere = start !== some.start
          if (isElsewhere) {
            some.own.add("length")
          }
          some.start = start
          return isElsewhere ? some.rooms : []
        })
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
        const input =
          kind === "hosts"
            ? { hosts: hosts(value as string[]) }
            : { [kind === "length" ? "durationMinutes" : kind]: value }
        await changeOne(about, some, input, () => {
          Object.assign(some, { [kind]: value })
          if (isOther) {
            some.own.add(kind)
          }
          return isOther && kind === "length" ? some.rooms : []
        })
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
    // Two of the others can have the same host at once, in different halls.
    const all = new Set([...model.dates(), ...model.others].map(({ id }) => id))
    await checkEverything(test, { all, over: all })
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
  const { first: firstSeed, seeds, tooRare } = seedsFor(30)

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
    usual.push(
      "halls in use",
      "halls free",
      "halls by date",
      "move TAKEN",
      "something else TAKEN",
      "hall of one taken TAKEN",
      "hall of one taken ok"
    )
    expect(tooRare(counts, usual, 1 / 10)).toEqual([])
  }, 600_000)
})
