// Signing up for every date of a series that's left.
import { canBookEvent, isStaff, seenEvents } from "./access.js"
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { placeBooker, readBooker, refuseDates, sendNew, whoBooks, type BookInput, type NewBooking } from "./booker.js"
import { isPresent, type Engine } from "./engine.js"
import { answerInvited, entryAgain, joinPlaces, readOwnOf } from "./joinEvent.js"
import { joinWhole } from "./joinWhole.js"
import {
  isBooked,
  loadAround,
  readDirectory,
  type LoadedBooking,
  type LoadedEvent,
  type LoadedSeries,
  type ReadOwn
} from "./load.js"
import { makeChange } from "./makeChange.js"
import { entryTo, noDatesLeft, notAllowed, refuse, type Entry } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { hostIds } from "./places.js"
import type { Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import { eventModel, type EventRow } from "./schema.js"
import { openSeries, type OpenSeries } from "./seriesAccess.js"
import { setTimer } from "./timers.js"
import { toSeries } from "./views.js"

/** Reads the dates of a series that are still ahead and that the caller can see, the soonest first. */
async function readDatesLeft(
  engine: Engine,
  { loaded: { series }, standing, isByLink }: OpenSeries,
  readOwn: ReadOwn
): Promise<LoadedEvent[]> {
  const rows = await engine.db.findMany<EventRow>({
    model: eventModel,
    where: [
      { field: "seriesId", value: series.id },
      { field: "status", value: "scheduled" },
      { field: "startTime", operator: "gt", value: engine.now }
    ],
    sortBy: { field: "startTime", direction: "asc" }
  })
  // One date can be private while the series isn't. A link to the series is for all of it.
  const isForAll = engine.trusted || isByLink || isStaff(standing)
  const seen = isForAll
    ? null
    : await seenEvents(
        engine,
        rows.map(({ id }) => id),
        series.orgId
      )
  return loadAround(
    engine,
    rows.filter(({ id }) => seen === null || seen.has(id)),
    readOwn
  )
}

/**
 * Books every date of a series that's left. Someone keeps the dates they have, gets their place where they were
 * invited, and has the rest on one new booking.
 */
export async function joinSeries(
  engine: Engine,
  asked: BookInput & { seriesId: string },
  { readFirst, request }: { readFirst: () => Promise<LoadedBooking | null>; request: string | null }
): Promise<{ loaded: LoadedBooking; overlaps: Overlap[] }> {
  const { config, now } = engine
  const isForPerson = asked.person !== undefined
  const opened = await openSeries(engine, asked.seriesId)
  const { standing } = opened
  const { series } = opened.loaded
  const isByStaff = isStaff(standing)
  requireStaff(isByStaff || !isForPerson, "Only a host or manager can book for someone else.")
  requireStaff(isByStaff || !asked.allowConflicts, "Only a host or manager can add someone when it's full.")
  const checked = await checkAdditionalFields(config, asked)
  const input = await runHook<BookInput>(engine, "book", checked, config.inputs.book, {
    series: toSeries(opened.loaded, opened.directory)
  })
  const { allowConflicts = false, skipTaken = false, waitlist = false } = input
  const entering = { isByStaff, allowConflicts, waitlist, isForPerson }
  const wanted: NewBooking = {
    booker: await readBooker(engine, input, series.orgId),
    additionalFields: keptAdditionalFields(config, input.additionalFields),
    idempotencyKey: input.idempotencyKey ?? null,
    request
  }
  const { userId } = wanted.booker
  const readOwn = readOwnOf(engine, input, { userId, orgId: series.orgId })

  let isRetry = false
  // It was just read, so the first try goes by that. When something changed since, it isn't saved.
  let first: LoadedSeries | null = opened.loaded
  return makeChange(
    engine,
    async (draft) => {
      const again = isRetry ? await readFirst() : null
      isRetry = true
      if (again) {
        return { loaded: again, overlaps: [] }
      }
      if (series.bookedAsWhole) {
        const known = first
        first = null
        return { loaded: await joinWhole(draft, { opened, known, wanted, readOwn, entering }), overlaps: [] }
      }
      const [dates] = await Promise.all([
        readDatesLeft(engine, opened, readOwn),
        readNumbers(draft, [userId].filter(isPresent))
      ])
      if (dates.length === 0) {
        refuse(noDatesLeft)
      }
      const directory = await readDirectory(engine, dates.flatMap(hostIds))
      const isTheirs = (loaded: LoadedEvent) => isBooked(loaded) && entryAgain(loaded, now, entering) === null
      const entryOf = async (loaded: LoadedEvent): Promise<Entry> => {
        const isAllowed = opened.isByLink || (await canBookEvent(engine, { loaded, directory, standing }))
        if (!opened.canBook || !isAllowed) {
          return { refusal: notAllowed, waits: false }
        }
        return (isBooked(loaded) && entryAgain(loaded, now, entering)) || entryTo(loaded, now, entering)
      }
      const open = await Promise.all(
        dates.filter((loaded) => !isTheirs(loaded)).map(async (loaded) => ({ loaded, ...(await entryOf(loaded)) }))
      )
      const refused = open.flatMap(({ loaded, refusal }) => (refusal ? [{ path: [loaded.event.id], refusal }] : []))
      const isAll = refused.length === open.length
      if (refused.length > 0 && (isAll || !skipTaken)) {
        refuseDates(engine, refused, isAll)
      }
      const joining = open.filter(({ refusal }) => refusal === null)
      const known = joining.map(({ loaded }) => loaded).filter(isBooked)
      const answered = await answerInvited(draft, known, wanted, entering)
      const rest = joining.filter(({ loaded }) => !isBooked(loaded))
      if (rest.length === 0) {
        const first = dates.find(isTheirs)
        return {
          loaded: answered[0] ?? (await joinPlaces(draft, first ? [first] : [], wanted, entering)),
          overlaps: []
        }
      }
      const booked = placeBooker(
        draft,
        rest.map(({ loaded, waits }) => ({
          loaded,
          isNew: false,
          waits,
          // A host who books for someone else has agreed by doing that.
          isRequest: loaded.event.settings.requiresConfirmation && !isForPerson
        })),
        wanted
      )
      booked.forEach((date) => setTimer(draft, date))
      return { loaded: sendNew(draft, booked, directory), overlaps: [] }
    },
    whoBooks(engine, isForPerson)
  )
}
