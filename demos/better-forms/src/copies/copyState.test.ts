import { addSeconds, subHours, subSeconds } from "date-fns"
import { expect, it } from "vite-plus/test"
import { datesIn } from "../lib/dates"
import { countAllMissing, describeCopy, isJustThere, ordinal, stateOf, triedUntil } from "./copyState"
import { copyWords } from "./copyWords"
import type { Copy, CopyApp } from "./webhooks"

const now = new Date("2027-01-12T14:30:00.000Z")
const app = { description: "Café job board", status: "enabled", failingSince: null } as CopyApp
const off = { ...app, status: "paused" } as CopyApp
const ago = (hours: number) => subHours(now, hours).toISOString()

/** What happened an hour ago, as a copy says it. */
const eventOf = (type: Copy["event"]["type"], isTest = false): Copy["event"] => ({
  id: "1",
  type,
  timestamp: ago(1),
  isTest,
  subjects: []
})

/** A copy that was sent an hour ago, unless something else is said. */
const copy = (changes: Partial<Copy> = {}) =>
  ({
    status: "pending",
    attemptCount: 0,
    lastAttempt: null,
    nextAttemptTime: null,
    createdAt: ago(1),
    event: eventOf("response.created"),
    ...changes
  }) as Copy

const tried = (status: "failed" | "delivered", startTime: string, statusCode: number | null = 500) =>
  ({ status, startTime, durationMs: 200, statusCode, error: null }) as NonNullable<Copy["lastAttempt"]>

/** What the page says about a copy, after some tries with the latest first. */
const wordsFor = (changes: Partial<Copy>, attempts: NonNullable<Copy["lastAttempt"]>[], of: CopyApp = app) => {
  const about = copy({ lastAttempt: attempts[0] ?? null, attemptCount: attempts.length, ...changes })
  const state = stateOf(of, about)
  return copyWords({
    app: of,
    copy: about,
    state,
    attempts,
    isAlone: false,
    dates: datesIn("UTC"),
    now
  })
}

it("knows how a copy is getting on", () => {
  const failed = { lastAttempt: tried("failed", ago(1)) }
  expect(stateOf(app, copy())).toBe("sending")
  expect(stateOf({ ...app, failingSince: ago(2) }, copy())).toBe("waiting")
  expect(stateOf(app, copy(failed))).toBe("missing")
  expect(stateOf(app, copy({ ...failed, status: "failed" }))).toBe("stopped")
  expect(stateOf(off, copy(failed))).toBe("stopped")
  expect(stateOf(off, copy({ status: "delivered" }))).toBe("arrived")
})

it("knows which copies still wait once an app is on again", () => {
  const failed = { lastAttempt: tried("failed", ago(1)) }
  expect(stateOf(app, copy(failed), now)).toBe("waiting")
  expect(stateOf(app, copy({ ...failed, nextAttemptTime: addSeconds(now, 60).toISOString() }), now)).toBe("sending")
  expect(stateOf(app, copy({ lastAttempt: tried("failed", addSeconds(now, 5).toISOString()) }), now)).toBe("missing")
})

it("counts what surely misses, also when only some of it was read", () => {
  const counted = { ...app, pendingCount: 105, failedCount: 5 }
  const failed = copy({ status: "failed", lastAttempt: tried("failed", ago(1)) })
  const read = [
    ...Array.from({ length: 97 }, () => copy()),
    ...Array.from({ length: 2 }, () => failed),
    { ...failed, event: eventOf("response.created", true) }
  ]
  // The app takes what it gets, so the 8 that wait and weren't read can be on their way too.
  expect(countAllMissing(counted, read, 2)).toEqual({ missingCount: 5, hasMoreMissing: true })
  expect(countAllMissing({ ...counted, pendingCount: 97 }, read, 2)).toEqual({ missingCount: 5, hasMoreMissing: false })
  // Nothing is on its way to one that's down or paused.
  const all = { missingCount: 110, hasMoreMissing: false }
  expect(countAllMissing({ ...counted, failingSince: ago(2) }, read, 99)).toEqual(all)
  expect(countAllMissing({ ...counted, status: "paused" }, read, 99)).toEqual(all)
})

it("only calls something new when it was late and just arrived", () => {
  const arrived = tried("delivered", subSeconds(now, 20).toISOString(), 200)
  expect(isJustThere(copy({ status: "delivered", lastAttempt: arrived }), now)).toBe(true)
  expect(isJustThere(copy({ status: "delivered", lastAttempt: arrived, createdAt: arrived.startTime }), now)).toBe(
    false
  )
  expect(isJustThere(copy({ status: "delivered", lastAttempt: tried("delivered", ago(1), 200) }), now)).toBe(false)
  expect(isJustThere(copy(), now)).toBe(false)
})

it("tries for three days, or less when an app took nothing before that", () => {
  expect(triedUntil(app, copy())).toEqual(new Date("2027-01-15T13:30:00.000Z"))
  expect(triedUntil({ ...app, failingSince: ago(24) }, copy())).toEqual(new Date("2027-01-14T14:30:00.000Z"))
  expect(triedUntil({ ...app, failingSince: ago(0) }, copy())).toEqual(new Date("2027-01-15T13:30:00.000Z"))
})

it("calls a copy by what it’s of", () => {
  const form = { id: "f", name: "What’s broken?", number: null, photoUrl: null }
  const ofAnswer = { answer: { id: "r", name: "Red bicycle", number: 34, photoUrl: null }, form }
  const ofForm = { answer: null, form }
  const unknown = { answer: undefined, form: undefined }
  const updated = copy({ event: eventOf("response.updated") })
  const deleted = copy({ event: eventOf("response.deleted") })
  const closed = copy({ event: eventOf("form.closed") })
  expect(describeCopy(copy(), ofAnswer)).toEqual({ title: "Red bicycle", about: "Answer 34" })
  expect(describeCopy(updated, ofAnswer)).toEqual({ title: "Red bicycle", about: "Answer 34, changed" })
  expect(describeCopy(deleted, ofForm)).toEqual({ title: "An answer", about: "Deleted" })
  expect(describeCopy(closed, ofForm)).toEqual({ title: "What’s broken?", about: "Closed" })
  expect(describeCopy(closed, unknown)).toEqual({ title: "The form", about: "Closed" })
  expect(describeCopy(copy(), unknown)).toEqual({ title: "An answer", about: "" })
  expect(describeCopy(copy({ event: eventOf("response.created", true) }), { answer: null, form: null })).toEqual({
    title: "Our test",
    about: "An example, not an answer"
  })

  // An app for all forms gets answers to different ones.
  expect(describeCopy(copy(), ofAnswer, true).about).toBe("Answer 34 in “What’s broken?”")
  expect(describeCopy(updated, ofAnswer, true).about).toBe("Answer 34, changed, in “What’s broken?”")
  expect(describeCopy(deleted, ofForm, true).about).toBe("Deleted from “What’s broken?”")
  expect(describeCopy(closed, ofForm, true)).toEqual({ title: "What’s broken?", about: "Closed" })
  expect(describeCopy(copy({ event: eventOf("form.deleted") }), { answer: null, form: null }, true)).toEqual({
    title: "A form",
    about: "Deleted"
  })
})

it("says how a copy is getting on, and what helps", () => {
  const [last, first] = [tried("failed", ago(0)), tried("failed", ago(49))]
  const arrived = tried("delivered", ago(0), 200)
  expect(wordsFor({}, [])).toMatchObject({ stage: "On its way", help: null })
  expect(wordsFor({}, [last]).help).toBe("Ask whoever runs it to take a look. We keep trying until Friday, 1:30 PM.")
  expect(wordsFor({ createdAt: ago(60) }, [last]).help).toMatch(/until tomorrow, 2:30 AM\.$/)
  expect(wordsFor({ createdAt: ago(73) }, [last]).help).toBe("Ask whoever runs it to take a look.")
  expect(wordsFor({}, [tried("failed", ago(1), null)]).heading).toBe("Café job board didn’t answer")
  expect(wordsFor({ status: "delivered" }, [arrived]).stage).toBe("Arrived on the first try")
  expect(wordsFor({ status: "delivered" }, [arrived, last])).toMatchObject({ stage: "It arrived just now" })
  // What's sent again after it arrived is about the first time it did.
  expect(wordsFor({ status: "delivered" }, [arrived, arrived]).stage).toBe("Arrived on the first try")

  const waiting = wordsFor({}, [], { ...app, failingSince: ago(2) })
  expect(waiting.stage).toBe("Waiting for its turn")
  expect(waiting.help).toBe("Nothing arrives there right now. We keep trying until Friday, 12:30 PM.")

  expect(wordsFor({ status: "failed" }, [last, first])).toEqual({
    stage: "2 tries in 2 days, until today at 2:30 PM",
    heading: "Café job board couldn’t save it",
    help: "We stopped trying. Ask whoever runs it to take a look, then send it again."
  })
  expect(wordsFor({ status: "failed", event: eventOf("response.created", true) }, [last]).stage).toBe(
    "It didn’t arrive"
  )
  expect(wordsFor({}, [last], off).help).toBe("Ask whoever runs it to take a look, then turn it on.")
  expect(wordsFor({}, [], off)).toEqual({
    stage: "Not sent yet",
    heading: "It’s waiting for Café job board",
    help: "It goes out once you turn the app on."
  })
})

it("counts every try, also those that weren’t read yet", () => {
  const [last, before] = [tried("failed", ago(0)), tried("failed", ago(49))]
  const words = (changes: Partial<Copy>, attempts: Parameters<typeof wordsFor>[1]) =>
    wordsFor({ attemptCount: 60, ...changes }, attempts)
  expect(words({}, [last, before]).stage).toBe("60 tries so far")
  expect(words({ lastAttempt: last }, []).stage).toBe("60 tries so far")
  expect(words({ status: "failed" }, [last, before]).stage).toBe("60 tries, until today at 2:30 PM")
  expect(words({ status: "delivered" }, [tried("delivered", ago(0), 200), before])).toEqual({
    stage: "It arrived just now",
    heading: "Café job board has it now",
    help: "There’s nothing else to do."
  })
  expect(words({ status: "delivered" }, [tried("delivered", ago(1), 200)]).stage).toBe("Arrived")
  // With only one, the log has all there is to know.
  const arrived = { status: "delivered", attemptCount: 1, lastAttempt: tried("delivered", ago(1), 200) } as const
  expect(words(arrived, []).stage).toBe("Arrived on the first try")
})

it("says which try it was", () => {
  expect([1, 2, 3, 4, 11, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "22nd"])
})
