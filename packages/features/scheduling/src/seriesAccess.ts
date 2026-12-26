// Who can see a series and what they can do with it. A date is an event, which goes by its own rules.
import type { Where } from "better-apps"
import {
  hideFor,
  isStaff,
  knowsWhere,
  mustAnswer,
  ownPlaces,
  roleOf,
  seenSeries,
  seriesStandings,
  sharesOf,
  type Standing
} from "./access.js"
import type { Config } from "./config.js"
import { engineOf, membersAmong, readOwnEmail, refuseHidden, type Context, type Engine } from "./engine.js"
import { ofEvent } from "./filters.js"
import {
  askingIn,
  isPartOfIt,
  loadLightly,
  loadSeries,
  partOfIt,
  readDirectory,
  type BookedEvent,
  type Directory,
  type LoadedSeries
} from "./load.js"
import {
  cancelledSeries,
  noDatesLeft,
  toBookRights,
  whyNotJoinSeries,
  whyNotLeave,
  whyNotSignUp,
  whyNotWait,
  type Asking
} from "./notice.js"
import type { EventSeries, Viewer } from "./records.js"
import { attendeeModel, eventModel, type AttendeeRow, type SeriesRow } from "./schema.js"
import { toRights, toSeries } from "./views.js"
import { seriesWaitlistCloses } from "./waitlistTime.js"

export type OpenSeries = {
  loaded: LoadedSeries
  directory: Directory
  standing: Pick<Standing, "isHost" | "isManager">
  /** Whether the app's rules let the caller book it, while sign-up is open. */
  canBook: boolean
  /** Whether only a link lets them see it. */
  isByLink: boolean
}

export type ShownSeries = { series: EventSeries; viewer: Viewer }

/** Works out what the caller is to some series of one organization. */
async function standOf(engine: Engine, all: readonly LoadedSeries[], directory: Directory): Promise<OpenSeries[]> {
  const { actor, config } = engine
  const { canBook } = config.options
  const standings = await seriesStandings(engine, all, directory)
  return Promise.all(
    all.map(async (loaded) => {
      const series = toSeries(loaded, directory)
      const standing = standings.get(loaded.series.id)!
      const isAllowed = isStaff(standing) || !canBook || (await canBook({ actor, series })) === true
      return { loaded, directory, standing, canBook: isAllowed, isByLink: false }
    })
  )
}

/** A date that's on and not over. */
const isAhead = ({ now }: Engine): Where[] => [
  { field: "status", value: "scheduled" },
  { field: "endTime", operator: "gt", value: now }
]

/** Reads the caller's places in the dates of some series that aren't over. A request whose time is up is no place. */
async function readOwnDates(
  engine: Engine,
  orgId: string | undefined,
  allSeries: readonly LoadedSeries[]
): Promise<BookedEvent[]> {
  const { actor, db } = engine
  const seriesIds = allSeries.map(({ series }) => series.id)
  if (!actor || seriesIds.length === 0) {
    return []
  }
  const isMember = orgId !== undefined && (await membersAmong(engine, [actor.userId], orgId)).has(actor.userId)
  const ways = await ownPlaces(engine, orgId, isMember)
  const found = await Promise.all(
    ways.map(async (where) =>
      db.findMany<AttendeeRow>({
        model: attendeeModel,
        where: [
          ...where,
          { field: "status", operator: "in", value: partOfIt },
          // A series can have far more people than someone has places, so the series of each of theirs is looked up.
          ofEvent(...isAhead(engine), {
            field: "seriesId",
            matches: [{ field: "id", operator: "in", value: seriesIds }]
          })
        ]
      })
    )
  )
  const rows = new Map(found.flat().map((row) => [row.id, row]))
  return (await loadLightly(engine, [...rows.values()], allSeries)).filter(({ place }) => isPartOfIt(place))
}

/** The dates of a series that are on and haven't started: how many there are, and when the next one starts. */
type Ahead = { count: number; next: Date | null }

/** Counts the dates that can still be booked, by the series. */
async function countAhead(engine: Engine, seriesIds: readonly string[]): Promise<(seriesId: string) => Ahead> {
  const none: Ahead = { count: 0, next: null }
  if (seriesIds.length === 0) {
    return () => none
  }
  const groups = await engine.db.countGroups({
    model: eventModel,
    where: [
      { field: "seriesId", operator: "in", value: seriesIds },
      ...isAhead(engine),
      { field: "startTime", operator: "gt", value: engine.now }
    ],
    groupBy: ["seriesId"],
    min: ["startTime"]
  })
  const found = new Map(
    groups.map(({ group, count, min }) => [group["seriesId"], { count, next: min?.["startTime"] as Date }])
  )
  return (seriesId) => found.get(seriesId) ?? none
}

/** Why nobody can book any date of a series that's booked by the date. The seats are each date's own. */
function whyNotAnyDate({ status, lastStartTime, settings }: SeriesRow, { now, isStaff: isLate }: Asking) {
  if (status === "cancelled") {
    return cancelledSeries
  }
  if (lastStartTime <= now) {
    return noDatesLeft
  }
  return isLate ? null : whyNotSignUp({ event: { startTime: lastStartTime, settings } }, now)
}

type RightsToBook = Pick<Viewer, "canBook" | "cannotBookReason" | "canJoinWaitlist">

/** Whether the caller can book a date of a series that's booked by the date. `dates` are their places in it. */
function dateRights(
  { now }: Engine,
  { loaded: { series }, standing, canBook }: OpenSeries,
  dates: readonly BookedEvent[],
  { count }: Ahead
): RightsToBook {
  const ahead = dates.filter(({ event }) => event.startTime > now)
  // Someone who was only asked to come books a date to get their place, also when sign-up isn't open.
  const asked = ahead.filter(({ place }) => place.status === "invited")
  const refusal = whyNotAnyDate(series, { now, isStaff: isStaff(standing) || asked.length > 0 })
  const isIn = dates.length > 0 && ahead.length - asked.length >= count
  const rights = toBookRights(refusal, { isAllowed: canBook, isIn })
  return { ...rights, canJoinWaitlist: rights.canBook && series.settings.waitlist !== null }
}

/** What the caller can do with a series that's booked as a whole. `dates` are their places in it. */
function wholeRights(
  { now }: Engine,
  { loaded: { series, crowd }, standing, canBook }: OpenSeries,
  dates: readonly BookedEvent[],
  { next }: Ahead
): RightsToBook & Pick<Viewer, "canReschedule" | "canCancel" | "canDecide"> {
  const asking = { now, isStaff: isStaff(standing) }
  const booking = dates[0]?.booking
  const isInvited = booking?.status === "invited"
  // Someone who was invited doesn't need sign-up to be open, only a seat.
  const joining = { now, isStaff: asking.isStaff || isInvited }
  const refusal = crowd && whyNotJoinSeries({ series, crowd, next }, joining)
  const rights = toBookRights(refusal, { isAllowed: canBook, isIn: booking !== undefined && !isInvited })
  return {
    ...rights,
    canJoinWaitlist:
      rights.cannotBookReason === "full" &&
      crowd !== null &&
      whyNotWait(series.settings.waitlist, { crowd, closes: seriesWaitlistCloses(series) }, now) === null,
    canReschedule: false,
    canCancel:
      series.status === "scheduled" &&
      booking !== undefined &&
      whyNotLeave({ booking, series, events: dates }, asking) === null,
    canDecide: asking.isStaff && series.status === "scheduled" && crowd !== null && askingIn(crowd) > 0
  }
}

/** Shows some series as the caller sees them, in as many queries as for one. */
async function showAll(engine: Engine, orgId: string | undefined, all: readonly OpenSeries[]): Promise<ShownSeries[]> {
  const { now } = engine
  const countIn = async (some: readonly OpenSeries[]) =>
    countAhead(
      engine,
      some.map(({ loaded }) => loaded.series.id)
    )
  const isOpenAsWhole = ({ loaded: { series }, canBook }: OpenSeries) => canBook && series.bookedAsWhole
  const [own, aheadInWhole] = await Promise.all([
    readOwnDates(
      engine,
      orgId,
      all.map(({ loaded }) => loaded)
    ),
    countIn(all.filter(isOpenAsWhole))
  ])
  const ownIn = ({ id }: SeriesRow) => own.filter(({ event }) => event.seriesId === id)
  // For the others it only matters to someone who's in one of their dates.
  const aheadInOthers = await countIn(all.filter((one) => !isOpenAsWhole(one) && ownIn(one.loaded.series).length > 0))
  return all.map((opened) => {
    const { loaded, directory, standing } = opened
    const { series } = loaded
    const isStaffHere = isStaff(standing)
    const dates = ownIn(series)
    const record = toSeries(loaded, directory)
    const isBooker = dates.length > 0
    const rights = dates.map((date) => toRights(date, { now, isStaff: isStaffHere }))
    const hasPlace = dates.some(({ place }) => knowsWhere(place))
    return {
      series: isStaffHere ? record : { ...record, ...hideFor(record, hasPlace) },
      viewer: {
        bookingId: dates[0]?.booking.id ?? null,
        role: roleOf({ isHost: standing.isHost, isBooker }),
        canManage: isStaffHere,
        canReschedule: rights.some(({ canReschedule }) => canReschedule),
        canCancel: rights.some(({ canCancel }) => canCancel),
        canDecide: false,
        mustAnswer: dates.some((date) => mustAnswer(engine, date, { isBooker })),
        ...(series.bookedAsWhole ? wholeRights : dateRights)(
          engine,
          opened,
          dates,
          (isOpenAsWhole(opened) ? aheadInWhole : aheadInOthers)(series.id)
        )
      }
    }
  })
}

/** Shows a page of series, in the same order. */
export async function showSeries(
  engine: Engine,
  orgId: string | undefined,
  rows: readonly SeriesRow[]
): Promise<ShownSeries[]> {
  const loaded = await loadSeries(
    engine,
    rows.map(({ id }) => id)
  )
  const inOrder = rows.flatMap(({ id }) => loaded.find(({ series }) => series.id === id) ?? [])
  const directory = await readDirectory(
    engine,
    inOrder.flatMap(({ hostIds }) => hostIds)
  )
  return showAll(engine, orgId, await standOf(engine, inOrder, directory))
}

/**
 * Opens a series for whoever can see it: its hosts, whoever has a date of it, whom the app's rules let, and with a
 * link.
 */
export async function openSeries(engine: Engine, seriesId: string): Promise<OpenSeries> {
  const { actor, config, trusted } = engine
  // Their own dates are found by their address too, which is looked up while the series is.
  const [[loaded]] = await Promise.all([loadSeries(engine, [seriesId]), readOwnEmail(engine)])
  if (!loaded) {
    return refuseHidden(engine, "series")
  }
  const { orgId } = loaded.series
  const look = async () => {
    const isSeen = trusted || (await seenSeries(engine, [seriesId], orgId)).has(seriesId)
    return { isSeen, shares: isSeen ? [] : await sharesOf(engine, "series", loaded.series) }
  }
  const [{ isSeen, shares }, directory] = await Promise.all([
    look(),
    readDirectory(engine, [...loaded.hostIds, actor?.userId ?? null])
  ])
  if (!isSeen && shares.length === 0) {
    refuseHidden(engine, "series")
  }
  const [opened] = await standOf(engine, [loaded], directory)
  if (isSeen) {
    return opened!
  }
  // A link lets someone see it, and only the app's own rule lets them book with one.
  const { canBookWhenShared } = config.options
  const series = toSeries(loaded, directory)
  const allowed = canBookWhenShared
    ? await Promise.all(shares.map(async (share) => canBookWhenShared({ actor, share, series })))
    : []
  const canBook = allowed.includes(true)
  return { ...opened!, standing: { isHost: false, isManager: false }, canBook, isByLink: true }
}

export async function getSeries(
  config: Config,
  context: Context,
  { seriesId }: { seriesId: string }
): Promise<ShownSeries> {
  const engine = engineOf(config, context)
  const opened = await openSeries(engine, seriesId)
  const [shown] = await showAll(engine, opened.loaded.series.orgId, [opened])
  return shown!
}
