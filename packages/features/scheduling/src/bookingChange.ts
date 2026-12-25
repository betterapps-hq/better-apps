// What every call that changes a booking goes through.
import type { StandardSchemaV1 } from "better-apps"
import {
  isStaff,
  openBooking,
  showBooking,
  whoActs,
  type OpenBooking,
  type ShownBooking,
  type Standing
} from "./access.js"
import { type Draft } from "./change.js"
import { requireActor, type Engine } from "./engine.js"
import { forbid } from "./errors.js"
import { eventIn } from "./getAvailability.js"
import type { BookedEvent } from "./load.js"
import { makeChange } from "./makeChange.js"
import type { Overlap } from "./records.js"
import { runHook } from "./rules.js"
import { toBooking, toBookingEvent } from "./views.js"
import { passOn } from "./waitlist.js"

type OfBooking = { bookingId: string; key?: string | undefined }

type Change<Input> = {
  /** Refuses someone who can't do this, before the app's hook runs, and again on what's there when it's saved. */
  allow: (opened: OpenBooking, input: Input) => void
  /** Who does it, for the log and the messages. */
  by: (opened: OpenBooking, input: Input) => Draft["by"]
  /** Checks what the app keeps with it by the app's own schema, before the hook gets it. */
  check?: (asked: Input) => Promise<Input>
  work: (draft: Draft, opened: OpenBooking, input: Input) => Promise<Overlap[] | void> | Overlap[] | void
}

type Changed = { shown: ShownBooking; overlaps: Overlap[]; opened: OpenBooking; previousKey: string }

/**
 * Opens a booking, checks who may change it, asks the app's hook, and then works the change out. When something else
 * changed one of its events meanwhile, it's opened again.
 */
export async function changeOpened<Input extends OfBooking>(
  engine: Engine,
  name: string,
  asked: Input,
  schema: StandardSchemaV1<unknown, Input>,
  { allow, by, check, work }: Change<Input>
): Promise<Changed> {
  const before = await openBooking(engine, asked)
  allow(before, asked)
  const input = await runHook(engine, name, check ? await check(asked) : asked, schema, {
    booking: toBooking(before, before.directory),
    events: before.events.map((event) => toBookingEvent(event, before.directory, { now: engine.now }))
  })
  const previousKey = before.booking.key
  let first: OpenBooking | null = before
  return makeChange(
    engine,
    async (draft) => {
      const opened = first ?? (await openBooking(engine, asked))
      first = null
      allow(opened, input)
      const overlaps = (await work(draft, opened, input)) ?? []
      await passOn(draft)
      return { shown: showBooking(engine, opened), overlaps, opened, previousKey }
    },
    by(before, asked)
  )
}

/** One date of a booking, and what the caller is to it. */
export function dateIn(opened: OpenBooking, eventId: string): { loaded: BookedEvent; standing: Standing } {
  const { loaded, index } = eventIn(opened, eventId)
  return { loaded, standing: opened.standings[index]! }
}

export const byForDate =
  (engine: Engine) =>
  (opened: OpenBooking, { eventId }: { eventId: string }) =>
    whoActs(engine, opened.booking, dateIn(opened, eventId).standing)

export function requireTheirs(engine: Engine, isTheirs: boolean): void {
  if (!isTheirs) {
    requireActor(engine)
    forbid("Only whoever booked this and its hosts can change it.")
  }
}

export const isTheirs = (standing: Standing) => standing.isBooker || isStaff(standing)
