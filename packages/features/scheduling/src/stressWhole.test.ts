// Random classes that are booked as a whole: people sign up, ask, are invited, answer and leave, while hosts move, cancel
// and add dates and change the seats. What everyone has is checked against a second, simpler calculation.
import { describe, expect, it, vi } from "vite-plus/test"
import { at, colleagues, guest, setup, stopTheClock, type TestApp } from "../test/app.js"
import { checkEverything } from "../test/check.js"
import { chance, compare } from "../test/random.js"
import { checkStatuses } from "../test/statuses.js"
import { SchedulingError } from "./errors.js"

stopTheClock()

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

type Status = "confirmed" | "pending" | "invited" | "declined" | "cancelled"
type Answer = "yes" | "no" | "maybe"

/** Someone's booking, as the second calculation has it. */
type Member = {
  id: string
  key: string
  name: string
  userId: string | null
  isInvited: boolean
  status: Status
  requestId: string | null
  /** In milliseconds. */
  answerBy: number | null
  /** The same, also once it was answered. */
  asksUntil: number | null
  /** Their status on each date they have a place on, as it was when that date started. */
  rows: Map<string, Status>
  answers: Map<string, Answer | null>
  /** The dates that got another time since they last said yes to it. */
  fresh: Set<string>
}

type EventDate = { id: string; start: number; isOn: boolean; isMovedAlone: boolean }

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

const isPart = (status: Status) => status === "confirmed" || status === "pending" || status === "invited"

/** The steps of the set that's running, for a failure to show the latest. */
const steps: string[] = []

async function tryOut(seed: number, counts: Record<string, number>) {
  steps.length = 0
  const random = chance(seed)
  vi.setSystemTime(at("2027-01-04T08:00"))
  const count = (name: string) => void (counts[name] = (counts[name] ?? 0) + 1)
  const limits = { rowsPerChange: random.pick([3, 7, 1000]), daysPlannedAhead: 21 }
  const test = setup({ limits }, { people: colleagues, isShuffled: random.isLikely(0.5) }) as TestApp
  const { api } = test
  const ada = test.as("ada")
  const settings = {
    capacity: random.pick([2, 4, 6]),
    requiresConfirmation: random.isLikely(0.4),
    confirmWithin: random.pick([null, 6 * 60, 5 * 24 * 60]),
    minimumCancellationNotice: random.pick([0, 0, 2 * 24 * 60]),
    disableCancelling: random.isLikely(0.15),
    closesAt: random.isLikely(0.5) ? at("2027-01-25T12:00") : null
  }
  const isEndless = random.isLikely(0.3)
  const made = await api.createEvent(
    {
      title: "Epee",
      startTime: at("2027-01-06T18:00"),
      durationMinutes: 60,
      timeZone: "UTC",
      recurrence: isEndless ? "FREQ=WEEKLY;BYDAY=MO,WE" : `FREQ=WEEKLY;BYDAY=MO,WE;COUNT=${4 + random.below(4)}`,
      bookedAsWhole: true,
      isPublic: true,
      hosts: [{ userId: "maya" }],
      ...settings
    },
    ada
  )
  const seriesId = made.seriesId!
  const members: Member[] = []
  let dates: EventDate[] = []
  let guests = 0
  // Of its own, so what people and hosts do for a seed stays the same.
  const looking = chance(seed + 500_000)

  const readDates = async (): Promise<EventDate[]> => {
    const input = { seriesId, from: new Date(0), limit: 100, status: ["scheduled" as const, "cancelled" as const] }
    const { events } = await api.listEvents(input, ada)
    return events.map(({ id, startTime, status, originalStartTime }) => ({
      id,
      start: startTime.getTime(),
      isOn: status === "scheduled",
      isMovedAlone: startTime.getTime() !== originalStartTime?.getTime()
    }))
  }
  const isLeft = ({ isOn, start }: EventDate) => !isOn || start > Date.now()
  const ahead = () => dates.filter(({ isOn, start }) => isOn && start > Date.now()).sort((a, b) => a.start - b.start)
  const isClassOn = () => dates.some(({ isOn }) => isOn)
  const taken = () => members.filter(({ status }) => status === "confirmed" || status === "pending").length

  /** Gives someone another status, on every date that's left. */
  const become = (member: Member, status: Status) => {
    member.status = status
    member.answerBy = status === "pending" ? member.answerBy : null
    dates.filter(isLeft).forEach(({ id }) => {
      if (member.rows.has(id)) {
        member.rows.set(id, status)
      }
    })
  }
  const runOut = () =>
    members
      .filter(({ status, answerBy }) => status === "pending" && answerBy !== null && answerBy <= Date.now())
      .forEach((member) => become(member, "declined"))

  /** Takes over what a host did to the dates, and what that means for the people in them. */
  const follow = async () => {
    const next = await readDates()
    const before = new Map(dates.map((date) => [date.id, date]))
    const wasAhead = ahead().length > 0
    for (const date of next) {
      const was = before.get(date.id)
      for (const member of members.filter(({ status }) => isPart(status))) {
        if (!was) {
          const said = member.isInvited && member.status === "invited"
          const latest = [...dates].sort((a, b) => b.start - a.start).map(({ id }) => member.answers.get(id) ?? null)
          const answer = said ? (latest.find((one) => one !== null) ?? null) : "yes"
          member.rows.set(date.id, member.status)
          member.answers.set(date.id, answer)
        } else if (was.start !== date.start && member.rows.has(date.id)) {
          member.fresh.add(date.id)
          // One that's over and comes back is about whatever they have now.
          member.rows.set(date.id, member.status)
        }
      }
    }
    dates = next
    // Once the last date has started, a request that's left ends at its own deadline.
    if (wasAhead && ahead().length === 0) {
      for (const member of members.filter(({ status }) => status === "pending")) {
        become(member, "cancelled")
        // Their request ends on every date it still waited for, also one that went by.
        member.rows.forEach((status, id) => status === "pending" && member.rows.set(id, "cancelled"))
      }
    }
  }

  const whyNot = ({ isStaff }: { isStaff: boolean }): string => {
    const [next] = ahead()
    if (!isClassOn()) {
      return "CONFLICT"
    }
    const first = Math.min(...dates.filter(({ isOn }) => isOn).map(({ start }) => start))
    const closes = Math.min(settings.closesAt?.getTime() ?? first, next?.start ?? 0)
    if (!next || (!isStaff && Date.now() >= closes)) {
      return "CLOSED"
    }
    return taken() >= settings.capacity ? "FULL" : "ok"
  }

  const addMember = (
    {
      id,
      name,
      userId,
      requestId,
      answerBy
    }: { id: string; name: string | null; userId: string | null } & {
      requestId: string | null
      answerBy: Date | null
    },
    key: string,
    status: Status
  ) => {
    const left = dates.filter(isLeft)
    members.push({
      id,
      key,
      name: name ?? id,
      userId,
      isInvited: status === "invited",
      status,
      requestId,
      answerBy: answerBy?.getTime() ?? null,
      asksUntil: answerBy?.getTime() ?? null,
      rows: new Map(left.map((date) => [date.id, status])),
      answers: new Map(left.map((date) => [date.id, status === "invited" ? null : "yes"])),
      fresh: new Set()
    })
  }

  const look = async (about: string) => {
    runOut()
    const isOn = isClassOn()
    const own = (member: Member): Status => (!isOn && isPart(member.status) ? "cancelled" : member.status)
    const { series } = await api.getSeries({ seriesId }, ada)
    const left = isOn && ahead().length > 0 ? Math.max(0, settings.capacity - taken()) : 0
    compare(
      `${about}: class`,
      [series.status, isOn && ahead().length > 0 ? series.seatsLeft : 0],
      [isOn ? "scheduled" : "cancelled", left]
    )
    const all = ["confirmed", "pending", "invited", "declined", "cancelled"] as const
    const { attendees, counts: has } = await api.listSeriesAttendees({ seriesId, limit: 100, status: [...all] }, ada)
    const inOrder = <Row extends { id: string }>(rows: Row[]) => rows.sort((a, b) => (a.id < b.id ? -1 : 1))
    compare(
      `${about}: people`,
      inOrder(attendees.map(({ id, status, answerBy }) => ({ id, status, answerBy: answerBy?.getTime() ?? null }))),
      inOrder(members.map((one) => ({ id: one.id, status: own(one), answerBy: isOn ? one.answerBy : null })))
    )
    compare(
      `${about}: counts`,
      all.map((one) => `${one} ${has?.status[one]}`),
      all.map((one) => `${one} ${members.filter((some) => own(some) === one).length}`)
    )
    for (const member of members) {
      const { events } = await api.getBooking({ bookingId: member.id })
      compare(
        `${about}: dates of ${member.name}`,
        inOrder(events.map(({ id, status, answer }) => ({ id, status, answer }))),
        inOrder(
          dates
            .filter(({ id }) => member.rows.has(id))
            .map((date) => {
              const had = member.rows.get(date.id)!
              // A date that went by while they still waited runs out like the request.
              const status = had === "pending" && (member.asksUntil ?? 0) <= Date.now() ? "declined" : had
              return {
                id: date.id,
                status: !date.isOn && isPart(status) ? "cancelled" : status,
                answer: member.answers.get(date.id) ?? null
              }
            })
        )
      )
    }
    await checkStatuses(test, looking, { seriesId, eventIds: dates.map(({ id }) => id), isWhole: true })
    checkEverything(
      test,
      { all: new Set(), over: new Set(dates.map(({ id }) => id)), crowded: new Set() },
      {
        seats: false
      }
    )
  }

  /** Whose booking it is, as a call names them. */
  const refOf = ({ id: bookingId, key }: Member) => ({ bookingId, ...(key === "" ? {} : { key }) })
  const actorOf = ({ userId }: Member) => (userId === null ? guest : test.as(userId))

  /** What people do. */
  const act = async (about: string, action: string) => {
    const known = members.length > 0 ? random.pick(members) : null
    const now = Date.now()
    if (action === "join") {
      const isKnown = known !== null && known.userId !== null && random.isLikely(0.3)
      const free = colleagues.filter(({ id }) => !members.some(({ userId }) => userId === id)).map(({ id }) => id)
      const other = random.isLikely(0.4) && free.length > 0 ? random.pick(free) : null
      const userId = isKnown ? known.userId : other
      const name = `G${(guests += 1)}`
      const real = await outcome(
        userId === null
          ? api.book({ seriesId, name, email: `${name}@client.test` }, guest)
          : api.book({ seriesId }, test.as(userId))
      )
      const current = userId === null ? null : members.find((one) => one.userId === userId && isPart(one.status))
      const isSame =
        current !== null &&
        current !== undefined &&
        [...current.rows].some(([id]) => dates.some((one) => one.id === id && isLeft(one)))
      if (isSame && isClassOn() && current.status !== "invited") {
        compare(`${about}: answer`, [real.code, real.result?.booking.id], ["ok", current.id])
        count("join again")
      } else {
        const wanted = whyNot({ isStaff: isSame })
        compare(`${about}: answer`, [real.code], [wanted])
        count(`join ${wanted}`)
        if (real.result && isSame) {
          compare(`${about}: booking`, [real.result.booking.id], [current.id])
          become(current, "confirmed")
          current.answers.forEach(
            (_, id) => dates.some((one) => one.id === id && isLeft(one)) && current.answers.set(id, "yes")
          )
          current.fresh.clear()
        } else if (real.result) {
          const { booking, key } = real.result
          const status = settings.requiresConfirmation ? "pending" : "confirmed"
          const next = ahead()[0]!.start
          const answerBy =
            settings.confirmWithin === null ? next : Math.min(next, now + settings.confirmWithin * minute)
          compare(
            `${about}: booking`,
            [booking.status, booking.answerBy?.getTime() ?? null],
            [status, status === "pending" ? answerBy : null]
          )
          addMember(booking, key ?? "", status)
        }
      }
    } else if (action === "invite" || action === "add") {
      const name = `G${(guests += 1)}`
      const people = [{ name, email: `${name}@client.test` }]
      const real = await outcome<{ bookings: Parameters<typeof addMember>[0][] }>(
        action === "add"
          ? api.addSeriesAttendees({ seriesId, people }, ada)
          : api.inviteToSeries({ seriesId, people }, ada)
      )
      const wanted = whyNot({ isStaff: true })
      compare(`${about}: answer`, [real.code], [wanted === "FULL" ? "ok" : wanted])
      compare(
        `${about}: places`,
        [real.result?.bookings.length ?? 0],
        [wanted === "ok" || (wanted === "FULL" && action === "invite") ? 1 : 0]
      )
      count(`${action} ${wanted}`)
      const [booking] = real.result?.bookings ?? []
      if (booking) {
        const key = (await api.getBookingKeys({ bookingIds: [booking.id] })).keys[booking.id] ?? ""
        addMember(booking, key, action === "add" ? "confirmed" : "invited")
      }
    } else if (action === "answer" && known) {
      const answer = random.pick(["yes", "yes", "no", "maybe"] as const)
      const real = await outcome(api.answerInvitation({ ...refOf(known), answer }, actorOf(known)))
      const reason = whyNot({ isStaff: true })
      const isFull = reason === "FULL" && answer === "yes" && known.status === "invited"
      const whenOpen = reason === "FULL" && !isFull ? "ok" : reason
      const wanted = known.isInvited && isPart(known.status) ? whenOpen : "CONFLICT"
      compare(`${about}: answer ${answer} of ${known.status}`, [real.code], [wanted])
      count(`answer ${answer} ${wanted}`)
      if (real.result) {
        const isSame = ahead().every(({ id }) => known.answers.get(id) === answer && !known.fresh.has(id))
        if (!isSame) {
          become(known, answer === "yes" ? "confirmed" : "invited")
          dates.filter(isLeft).forEach(({ id }) => known.answers.has(id) && known.answers.set(id, answer))
          dates.filter(isLeft).forEach(({ id }) => known.fresh.delete(id))
        }
      }
    } else if (action === "date" && known) {
      const some = random.pick(dates)
      const answer = random.pick(["yes", "no", "no"] as const)
      const real = await outcome(api.answerBookingEvent({ ...refOf(known), eventId: some.id, answer }, actorOf(known)))
      if (known.rows.has(some.id) && known.status === "confirmed" && some.isOn) {
        compare(`${about}: answer ${answer}`, [real.code], [some.start > now ? "ok" : "CLOSED"])
      } else {
        compare(`${about}: refused`, [real.result === null], [true])
      }
      count(`date ${answer} ${real.code}`)
      if (real.result) {
        known.answers.set(some.id, answer)
        known.fresh.delete(some.id)
        if (answer === "yes") {
          ahead()
            .filter(({ isMovedAlone }) => !isMovedAlone)
            .forEach(({ id }) => known.fresh.delete(id))
        }
      }
    } else if (action === "decide" && known) {
      const pending = members.filter(({ status }) => status === "pending")
      const one = pending.length > 0 ? random.pick(pending) : known
      const status = random.pick(["confirmed", "confirmed", "declined"] as const)
      const real = await outcome(
        api.answerRequest({ bookingId: one.id, requestId: one.requestId ?? "none", status }, test.as("maya"))
      )
      if (one.status === "pending") {
        compare(`${about}: answer`, [real.code], ["ok"])
        become(one, status)
      } else {
        compare(`${about}: refused`, [real.result === null || one.status === status], [true])
      }
      count(`decide ${real.code}`)
    } else if (action === "leave" && known) {
      const real = await outcome(api.cancelBooking(refOf(known), actorOf(known)))
      const left = dates.filter((date) => isLeft(date) && known.rows.has(date.id))
      const next = left.filter(({ isOn }) => isOn).sort((a, b) => a.start - b.start)
      const hasNewTime = next.some(({ id, isMovedAlone }) => known.fresh.has(id) && !isMovedAlone)
      let wanted = "ok"
      if (isPart(known.status)) {
        if (left.length === 0) {
          wanted = "CLOSED"
        } else if (next.length > 0 && !known.isInvited && !hasNewTime) {
          const isLate = next[0]!.start - settings.minimumCancellationNotice * minute < now
          const byTime = isLate ? "CLOSED" : "ok"
          wanted = settings.disableCancelling ? "FORBIDDEN" : byTime
        }
      }
      compare(`${about}: answer of ${known.status}`, [real.code], [wanted])
      count(`leave ${wanted}`)
      if (wanted === "ok" && isPart(known.status)) {
        become(known, "cancelled")
      }
    }
  }

  /** What hosts do. */
  const host = async (action: string) => {
    const some = random.pick(dates)
    const [next] = ahead()
    if (action === "move date" && some.isOn && some.start > Date.now()) {
      const start = Math.max(Date.now() + hour, some.start + random.pick([-2 * day, -hour, hour, 3 * day]))
      count(`${action} ${(await outcome(api.updateEvent({ eventId: some.id, startTime: new Date(start) }, ada))).code}`)
    } else if (action === "cancel date" && some.isOn && some.start > Date.now()) {
      await api.cancelEvent({ eventId: some.id }, ada)
      count(action)
    } else if (action === "back" && !some.isOn) {
      const startTime = random.isLikely(0.5) || some.start <= Date.now() ? new Date(Date.now() + 5 * day) : undefined
      await api.updateEvent({ eventId: some.id, status: "scheduled", ...(startTime ? { startTime } : {}) }, ada)
      count(action)
    } else if (action === "move" && next) {
      const startTime = new Date(Math.max(Date.now() + hour, next.start + random.pick([-hour, hour, day])))
      const real = await outcome(api.updateSeries({ seriesId, startTime }, ada))
      count(`move ${real.code}`)
    } else if (action === "end") {
      const { recurrence } = (await api.getSeries({ seriesId }, ada)).series
      const plain = recurrence.replace(/;(?:COUNT|UNTIL)=\w+/, "")
      const real = await outcome(
        api.updateSeries({ seriesId, recurrence: `${plain};COUNT=${2 + random.below(12)}` }, ada)
      )
      count(`end ${real.code}`)
    } else if (action === "seats" && next) {
      const capacity = random.pick([1, 2, 4, 6, 8])
      await api.updateSeries({ seriesId, capacity }, ada)
      settings.capacity = capacity
      count(action)
    } else if (action === "cancel" && random.isLikely(0.5)) {
      count(`cancel ${(await outcome(api.cancelSeries({ seriesId }, ada))).code}`)
    }
    // A big change reaches people a part at a time.
    await test.app.deliverEvents()
    await follow()
  }

  dates = await readDates()
  await look(`seed ${seed}, at first`)
  const byPeople = ["join", "join", "join", "invite", "add", "answer", "answer", "date", "decide", "decide", "leave"]
  const byHosts = ["move date", "cancel date", "back", "move", "end", "seats", "cancel"]
  for (let step = 0; step < 24; step += 1) {
    vi.setSystemTime(Date.now() + 1000 + random.pick([0, 0, 1, 5, 30, 60]) * hour)
    runOut()
    if (random.isLikely(0.6)) {
      await test.app.deliverEvents()
      await follow()
    }
    const action = random.pick(random.isLikely(0.7) ? byPeople : byHosts)
    const about = `seed ${seed}, step ${step}, ${action}`
    await (byPeople.includes(action) ? act(about, action) : host(action))
    const people = members.map(({ name, status, isInvited }) => `${name} ${status}${isInvited ? " by invitation" : ""}`)
    const when = dates.map(({ start, isOn }) => `${new Date(start).toISOString().slice(5, 16)}${isOn ? "" : " off"}`)
    steps.push(`${new Date().toISOString()} ${action}: ${people.join(", ")}; ${when.join(", ")}`)
    await look(about)
  }
  for (let run = 0; run < 5; run += 1) {
    await test.app.deliverEvents()
  }
  await follow()
  await look(`seed ${seed}, at last`)
  compare(`seed ${seed}: errors`, test.errors, [])
}

describe("random classes that are booked as a whole", () => {
  // `SEEDS=500 FIRST=1000 vp test run src/stressWhole.test.ts` tries others.
  const [firstSeed, seeds] = [Number(process.env["FIRST"] ?? 1), Number(process.env["SEEDS"] ?? 30)]

  it("have the people, seats and answers that a second calculation says", async () => {
    const counts: Record<string, number> = {}
    const failures: string[] = []
    for (let seed = firstSeed; seed < firstSeed + seeds; seed += 1) {
      try {
        await tryOut(seed, counts)
      } catch (error) {
        const { message, issues, actual } = error as Error & { issues?: unknown; actual?: unknown }
        const latest = steps.slice(-3).join("\n")
        failures.push(`seed ${seed}: ${message} ${JSON.stringify(issues ?? actual ?? "")} after\n${latest}`)
      }
    }
    if (process.env["COUNTS"]) {
      console.warn(JSON.stringify(counts))
    }
    expect(failures).toEqual([])
    const usual = ["join ok", "join FULL", "answer yes ok", "date no ok", "decide ok", "leave ok", "move ok", "back"]
    expect(usual.filter((name) => (counts[name] ?? 0) < seeds / 10)).toEqual([])
  }, 600_000)
})
