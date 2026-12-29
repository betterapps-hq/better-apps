import { isBefore } from "date-fns"
import type { DatesIn } from "../lib/dates"
import { count } from "../lib/words"
import { isJustThere, ordinal, triedUntil, type CopyState } from "./copyState"
import { nameOf, type Copy, type CopyApp } from "./webhooks"

interface AboutCopy {
  app: CopyApp
  copy: Copy
  state: CopyState
  /** Every try that was read, the latest first. */
  attempts: readonly { status: "delivered" | "failed"; startTime: string; statusCode: number | null }[]
  /** Whether there were earlier ones, which aren't read yet. */
  hasEarlier: boolean
  isTest: boolean
  /** Whether it has the whole page, with the button to send it again right under these words. */
  isAlone: boolean
  dates: DatesIn
  now: Date
}

export interface CopyWords {
  /** In short, beside its name. */
  stage: string
  /** On the copy itself. */
  heading: string
  /** What to do about it, if anything. */
  help: string | null
}

const joinSentences = (...sentences: (string | null)[]) => sentences.filter((sentence) => sentence !== null).join(" ")

/** How a copy is getting on, and what helps when it isn't. */
export function copyWords({
  app,
  copy,
  state,
  attempts,
  hasEarlier,
  isTest,
  isAlone,
  dates,
  now
}: AboutCopy): CopyWords {
  const name = nameOf(app)
  const tries = hasEarlier ? `${attempts.length}+ tries` : count(attempts.length, "try", "tries")
  const [last] = attempts
  if (state === "arrived") {
    if (hasEarlier) {
      return {
        stage: isJustThere(copy, now) ? "It arrived just now" : "Arrived",
        heading: `${name} has it now`,
        help: "There’s nothing else to do."
      }
    }
    // Someone can send it again once it's there, so the first of those that arrived is what counts.
    const nth = attempts.length - attempts.findLastIndex(({ status }) => status === "delivered")
    if (nth <= 1) {
      return { stage: "Arrived on the first try", heading: `${name} got it`, help: null }
    }
    return isJustThere(copy, now)
      ? { stage: "It arrived just now", heading: `It arrived on the ${ordinal(nth)} try`, help: null }
      : {
          stage: `Arrived on the ${ordinal(nth)} try`,
          heading: `${name} has it now`,
          help: "There’s nothing else to do."
        }
  }
  if (state === "sending") {
    return { stage: "On its way", heading: `It’s on its way to ${name}`, help: null }
  }
  const couldNot = last && last.statusCode === null ? `${name} didn’t answer` : `${name} couldn’t save it`
  const until = triedUntil(app, copy)
  // After that it's tried once more at most, which can take a while.
  const keepTrying = isBefore(now, until) ? `We keep trying until ${dates.until(until, now)}.` : null
  if (state === "waiting") {
    return {
      stage: last ? `${tries} so far` : "Waiting for its turn",
      heading: `It’s waiting for ${name}`,
      help: app.failingSince ? joinSentences("Nothing arrives there right now.", keepTrying) : null
    }
  }
  if (state === "missing") {
    return {
      stage: `${tries} so far`,
      heading: couldNot,
      help: joinSentences(`Ask whoever runs it to take a look${isAlone ? ", then send it again" : ""}.`, keepTrying)
    }
  }
  if (isTest) {
    return {
      stage: "It didn’t arrive",
      heading: couldNot,
      help: "It was only a test, so we don’t try it again by ourselves."
    }
  }
  const from = hasEarlier ? undefined : attempts.at(-1)
  const days = from && last ? dates.daysBetween(new Date(from.startTime), new Date(last.startTime)) : 0
  const stage = last
    ? `${tries}${days > 0 ? ` in ${count(days, "day")}` : ""}, until ${dates.ago(new Date(last.startTime), now)}`
    : "Not sent yet"
  if (app.status !== "enabled") {
    return {
      stage,
      heading: last ? couldNot : `It’s waiting for ${name}`,
      help: last ? "Ask whoever runs it to take a look, then turn it on." : "It goes out once you turn the app on."
    }
  }
  return {
    stage,
    heading: couldNot,
    help: "We stopped trying. Ask whoever runs it to take a look, then send it again."
  }
}
