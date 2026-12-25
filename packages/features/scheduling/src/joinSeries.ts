// Signing up for every date of a series that's left.
import { canBookEvent, isStaff, seenEvents } from "./access.js"
import { checkAdditionalFields, keptAdditionalFields } from "./additionalFields.js"
import { placeBooker, readBooker, refuseDates, sendNew, whoBooks, type BookInput, type NewBooking } from "./booker.js"
import { makeChange } from "./change.js"
import { isPresent, type Engine } from "./engine.js"
import { answerInvited, joinPlaces, readOwnOf } from "./joinEvent.js"
import { isBooked, loadAround, readDirectory, type LoadedBooking, type LoadedEvent, type ReadOwn } from "./load.js"
import { refuse, whyNotCome, whyNotJoin, type Refusal } from "./notice.js"
import { readNumbers } from "./numbers.js"
import { hostIds } from "./places.js"
import type { Overlap } from "./records.js"
import { requireStaff, runHook } from "./rules.js"
import { eventModel, type EventRow } from "./schema.js"
import { openSeries, type OpenSeries } from "./seriesAccess.js"
import { setTimer } from "./timers.js"
import { toSeries } from "./views.js"
import { joinClass } from "./wholeClass.js"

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
  // One date can be private while the class isn't. A link to the class is for all of it.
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
 * Books every date of a series that's left. Someone keeps the dates they have, gets their place where they were invited,
 * and has the rest on one new booking.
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
  const { allowConflicts = false, skipTaken = false } = input
  const lettingIn = { isByStaff, allowConflicts }
  const wanted: NewBooking = {
    booker: await readBooker(engine, input, series.orgId),
    additionalFields: keptAdditionalFields(config, input.additionalFields),
    idempotencyKey: input.idempotencyKey ?? null,
    request
  }
  const { userId } = wanted.booker
  const readOwn = readOwnOf(engine, input, { userId, orgId: series.orgId })

  let isRetry = false
  return makeChange(
    engine,
    async (draft) => {
      const again = isRetry ? await readFirst() : null
      isRetry = true
      if (again) {
        return { loaded: again, overlaps: [] }
      }
      if (series.bookedAsWhole) {
        return { loaded: await joinClass(draft, { opened, wanted, readOwn, lettingIn, isForPerson }), overlaps: [] }
      }
      const [dates] = await Promise.all([
        readDatesLeft(engine, opened, readOwn),
        readNumbers(draft, [userId].filter(isPresent))
      ])
      if (dates.length === 0) {
        refuse({ code: "CLOSED", message: "There are no dates left to book." })
      }
      const directory = await readDirectory(engine, dates.flatMap(hostIds))
      const isTheirs = (loaded: LoadedEvent) => isBooked(loaded) && loaded.place.status !== "invited"
      const whyNot = async (loaded: LoadedEvent): Promise<Refusal | null> => {
        const isAllowed = opened.isByLink || (await canBookEvent(engine, { loaded, directory, standing }))
        if (!opened.canBook || !isAllowed) {
          return { code: "FORBIDDEN", message: "You can't book this." }
        }
        const refusal = loaded.place
          ? whyNotCome(loaded, now, lettingIn)
          : whyNotJoin(loaded, { now, isStaff: isByStaff })
        const isLetIn = refusal?.code === "FULL" && allowConflicts && loaded.crowd.taken < loaded.crowd.most
        return isLetIn ? null : refusal
      }
      const open = await Promise.all(
        dates.filter((loaded) => !isTheirs(loaded)).map(async (loaded) => ({ loaded, refusal: await whyNot(loaded) }))
      )
      const refused = open.flatMap(({ loaded, refusal }) => (refusal ? [{ path: loaded.event.id, refusal }] : []))
      const isAll = refused.length === open.length
      if (refused.length > 0 && (isAll || !skipTaken)) {
        refuseDates(engine, refused, isAll)
      }
      const joining = open.filter(({ refusal }) => refusal === null).map(({ loaded }) => loaded)

      const answered = await answerInvited(draft, joining.filter(isBooked), wanted, lettingIn)
      const rest = joining.filter((loaded) => !isBooked(loaded))
      if (rest.length === 0) {
        const first = dates.find(isTheirs)
        return {
          loaded: answered[0] ?? (await joinPlaces(draft, first ? [first] : [], wanted, lettingIn)),
          overlaps: []
        }
      }
      const booked = placeBooker(
        draft,
        rest.map((loaded) => ({
          loaded,
          isNew: false,
          // A host who books for someone else has agreed by doing that.
          isRequest: loaded.event.settings.requiresConfirmation && !isForPerson
        })),
        wanted
      )
      booked.forEach(({ event }) => setTimer(draft, event))
      return { loaded: sendNew(draft, booked, directory), overlaps: [] }
    },
    whoBooks(engine, isForPerson)
  )
}
