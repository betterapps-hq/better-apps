// A queue's turn: what's due for it goes out in calls with many events, some time apart, since the owner of the queue has
// a limit for all the calls they make.
import type { WriteOperation } from "better-apps"
import {
  findHoldMs,
  giveUp,
  isOverTried,
  save,
  saveRefusal,
  saveSuccess,
  stillTaken,
  toAttemptRow,
  type Try
} from "./attempt.js"
import type { Config } from "./config.js"
import type { Tools } from "./context.js"
import { toFailed } from "./delivery.js"
import { readDestination } from "./destinations.js"
import { isKept } from "./eraseEvents.js"
import { QueueSetupError } from "./errors.js"
import type { Gate } from "./gate.js"
import { groupBy } from "./groupBy.js"
import { callQueue, openQueue, paceMs, toMessage, type Message, type OpenQueue } from "./queue.js"
import type { QueueAdapter } from "./queueAdapter.js"
import { isAccepted, noAnswer, type Answer } from "./request.js"
import { findEnabled, longestTurnMs, type Next, type Run } from "./run.js"
import { findNextTime, isDown, spacingMs } from "./schedule.js"
import { deliveryModel, eventModel, type DeliveryRow, type DestinationRow, type EventRow } from "./schema.js"
import { sleep } from "./sleep.js"
import { after } from "./times.js"
import { is, isIn, isUntil } from "./where.js"

/** A delivery that's due, with what's sent for it. */
type Due = { delivery: DeliveryRow; message: Message }

/**
 * How a call went: `accepted` when something got through, or there was nothing to send, and `notSetUp` when the app itself
 * can't send to this kind of queue.
 */
type Outcome = "accepted" | "refused" | "held" | "unsent" | "notSetUp"

/** What fits in one call, what's too big for any, and whether something is left for the next one. */
function pick(due: readonly Due[], { messageBytes, batchBytes }: QueueAdapter["limits"]) {
  const fitting: Due[] = []
  const tooLarge: Due[] = []
  let bytes = 0
  for (const one of due) {
    if (one.message.bytes > messageBytes) {
      tooLarge.push(one)
    } else if (bytes + one.message.bytes > batchBytes) {
      return { fitting, tooLarge, isMore: true }
    } else {
      fitting.push(one)
      bytes += one.message.bytes
    }
  }
  return { fitting, tooLarge, isMore: false }
}

/** What's due for a queue, the oldest first. While it's down, only the one that became due last. */
async function readDue({ db }: Tools, destination: DestinationRow, most: number): Promise<Due[]> {
  const deliveries = await db.findMany<DeliveryRow>({
    model: deliveryModel,
    where: [is("destinationId", destination.id), isUntil("nextAttemptTime", new Date())],
    sortBy: { field: "nextAttemptTime", direction: isDown(destination) ? "desc" : "asc" },
    limit: most
  })
  if (deliveries.length === 0) {
    return []
  }
  const events = await db.findMany<EventRow>({
    model: eventModel,
    where: [
      isIn(
        "id",
        deliveries.map(({ eventId }) => eventId)
      ),
      isKept
    ]
  })
  const messages = new Map(events.map((event) => [event.id, toMessage(event)]))
  return deliveries.flatMap((delivery) => {
    const message = messages.get(delivery.eventId)
    return message ? [{ delivery, message }] : []
  })
}

/** A write for each group of deliveries that have as many tries behind them. */
const forEachCount = (
  deliveries: readonly DeliveryRow[],
  toWrite: (group: readonly DeliveryRow[], attemptCount: number) => WriteOperation
): WriteOperation[] =>
  [...groupBy(deliveries, ({ attemptCount }) => attemptCount)].map(([count, group]) => toWrite(group, count))

const idsOf = (deliveries: readonly DeliveryRow[]) => deliveries.map(({ id }) => id)

/** Takes deliveries that are due, so nobody else tries them meanwhile. Returns those that nobody had yet. */
async function take({ db }: Tools, { holdMs }: Config, due: readonly Due[]): Promise<Due[]> {
  const now = new Date()
  const until = after(now, holdMs)
  const deliveries = due.map(({ delivery }) => delivery)
  const results = await db.batch(
    forEachCount(deliveries, (group, attemptCount) => ({
      type: "updateMany",
      model: deliveryModel,
      where: [
        isIn("id", idsOf(group)),
        is("status", "pending"),
        is("attemptCount", attemptCount),
        isUntil("nextAttemptTime", now)
      ],
      update: { attemptCount: attemptCount + 1, nextAttemptTime: until }
    }))
  )
  // Somebody else can have taken all of them in this very millisecond, and then what they saved looks just like this.
  if (results.every((changed) => changed === 0)) {
    return []
  }
  const taken = await db.findMany<DeliveryRow>({
    model: deliveryModel,
    where: [isIn("id", idsOf(deliveries)), is("status", "pending"), is("nextAttemptTime", until)]
  })
  const byId = new Map(taken.map((delivery) => [delivery.id, delivery]))
  return due.flatMap(({ delivery: { id }, message }) => {
    const delivery = byId.get(id)
    return delivery ? [{ delivery, message }] : []
  })
}

/** Undoes that deliveries were taken, since they were never sent. */
const giveBack = async ({ db }: Tools, deliveries: readonly DeliveryRow[]) =>
  db.batch(
    forEachCount(deliveries, (group, attemptCount) => ({
      type: "updateMany",
      model: deliveryModel,
      where: stillTaken(idsOf(group), group[0]!),
      update: { attemptCount: attemptCount - 1, nextAttemptTime: new Date() }
    }))
  )

/** Ends the deliveries of events that are too big for a queue. That's not the queue's doing, so it doesn't count there. */
async function refuseLarge(tools: Tools, destination: DestinationRow, taken: readonly Due[]): Promise<void> {
  const about = await readDestination(tools.db, destination)
  for (const { delivery, message } of taken) {
    const answer = noAnswer("TOO_LARGE")
    const details = { deliveryId: delivery.id, isManual: false, startTime: new Date(), error: "TOO_LARGE" } as const
    const attempt = toAttemptRow(answer, details)
    const failed = await toFailed(tools.db, { delivery, destination, event: message.event }, attempt)
    tools.emit("delivery.failed", { destination: about, delivery: failed }, { author: null })
    await save(tools, [attempt], [], {
      type: "updateMany",
      model: deliveryModel,
      where: stillTaken([delivery.id], delivery),
      update: { status: "failed", nextAttemptTime: null }
    })
  }
}

/** How long an answer keeps the whole queue waiting. One that's only about its own event comes before all others. */
const holdOf = (answer: Answer) => findHoldMs(answer) ?? -1

/** Saves what a call came to, for all the events that were in it. */
async function saveAnswers(
  { config, tools }: Run,
  destination: DestinationRow,
  tries: readonly (Try & { answer: Answer })[]
): Promise<Outcome> {
  const accepted = tries.filter(({ answer }) => isAccepted(answer))
  if (accepted.length > 0) {
    await saveSuccess(config, tools, destination, accepted)
  }
  const refused = tries.filter(({ answer }) => !isAccepted(answer))
  const alike = groupBy(refused, ({ delivery: { attemptCount }, answer: { statusCode, retryAfter, error } }) =>
    // The app hears of each one that has no tries left, so those are saved one by one.
    JSON.stringify([attemptCount, statusCode, retryAfter, error])
  )
  // The longest that the whole queue has to wait is saved last, so nothing that's saved for the others shortens it.
  const byHold = [...alike.values()].sort(([one], [other]) => holdOf(one!.answer) - holdOf(other!.answer))
  for (const [first, ...others] of byHold) {
    const isLast = first!.delivery.attemptCount > config.retryDelaysMs.length
    if (isLast && findHoldMs(first!.answer) === null) {
      for (const one of [first!, ...others]) {
        await saveRefusal(config, tools, destination, [one], one.answer)
      }
    } else {
      await saveRefusal(config, tools, destination, [first!, ...others], first!.answer)
    }
  }
  if (refused.some(({ answer }) => findHoldMs(answer) !== null)) {
    return "held"
  }
  return accepted.length > 0 ? "accepted" : "refused"
}

/** Makes one call with what's due, and says how it went, when it was made and whether there's more. */
async function sendCall(
  run: Run,
  destination: DestinationRow,
  queue: OpenQueue
): Promise<{ outcome: Outcome; startTime: Date; isMore: boolean }> {
  const { config, tools } = run
  const { limits } = queue.adapter
  const most = isDown(destination) ? 1 : limits.batchMessages
  const due = await readDue(tools, destination, most)
  if (due.length === 0) {
    return { outcome: "accepted", startTime: new Date(), isMore: false }
  }
  const picked = pick(due, limits)
  const isMore = picked.isMore || due.length === most
  const taken = await take(tools, config, [...picked.tooLarge, ...picked.fitting])
  const isLarge = ({ message }: Due) => message.bytes > limits.messageBytes
  const ended = taken.filter(({ delivery }) => isOverTried(config, delivery))
  for (const { delivery, message } of ended) {
    await giveUp(tools, destination, delivery, message.event)
  }
  const wanted = taken.filter((one) => !ended.includes(one))
  await refuseLarge(tools, destination, wanted.filter(isLarge))
  const sent = wanted.filter((one) => !isLarge(one))
  if (sent.length === 0) {
    return { outcome: "accepted", startTime: new Date(), isMore }
  }
  const deliveries = sent.map(({ delivery }) => delivery)
  const startTime = new Date()
  let answers
  try {
    answers = await callQueue(
      config,
      tools.measure,
      queue,
      sent.map(({ message }) => message)
    )
  } catch (error) {
    if (!(error instanceof QueueSetupError)) {
      throw error
    }
    await giveBack(tools, deliveries)
    tools.reportError(error)
    return { outcome: "notSetUp", startTime, isMore }
  }
  const tries: (Try & { answer: Answer })[] = []
  for (const [index, { delivery, message }] of sent.entries()) {
    const answer = answers[index]!
    const { error } = answer
    if (error === "NOT_SENT" || error === "UNREADABLE" || error === "NOT_OFFERED") {
      await giveBack(tools, deliveries)
      return { outcome: "unsent", startTime, isMore }
    }
    const attempt = toAttemptRow(answer, { deliveryId: delivery.id, isManual: false, startTime, error })
    tries.push({ delivery, event: message.event, attempt, answer })
  }
  return { outcome: await saveAnswers(run, destination, tries), startTime, isMore }
}

/** What `onError` hears of a queue that can't be sent to. */
const problems = {
  NOT_OFFERED: (id: string, type: string) =>
    `Webhook destination ${id} is a queue of the kind "${type}", which isn't in \`queues\`, so its events wait. Put the kind back, or remove the destination.`,
  UNREADABLE: (id: string) =>
    `The token of webhook destination ${id} can't be read, so its events wait. Put back the \`encryptionKey\` it was stored with, or have its owner enter the token again.`
}

/**
 * Makes calls until nothing is due, nothing gets through, the time is up, or a new event has planned the next one. It
 * has a place of the gate already, which others can use between two calls.
 */
export async function sendCalls(run: Run, destinationId: string, claim: Date, gate: Gate): Promise<Next> {
  const { config, tools, canStart, stop } = run
  const turnEnds = after(new Date(), longestTurnMs)
  for (let isFirst = true; canStart() && new Date() < turnEnds; isFirst = false) {
    const destination = await findEnabled(tools, destinationId)
    if (!destination?.queue) {
      return "unknown"
    }
    // The first call comes right after the claim, so it's made in any case. Otherwise a queue with many new events would
    // never get one.
    if (!isFirst && destination.nextSendTime?.getTime() !== claim.getTime()) {
      return "unknown"
    }
    const queue = await openQueue(config, destination)
    if (typeof queue === "string") {
      tools.reportError(new Error(problems[queue](destinationId, destination.queue.type)))
      return after(new Date(), spacingMs(destination))
    }
    const { outcome, startTime, isMore } = await sendCall(run, destination, queue)
    switch (outcome) {
      case "unsent":
        stop()
        return new Date()
      case "held":
        return "unknown"
      case "refused":
      case "notSetUp":
        return after(new Date(), spacingMs(destination))
      case "accepted":
        break
    }
    const nextCall = after(startTime, paceMs(queue.adapter))
    if (!isMore) {
      const next = await findNextTime(tools.db, destinationId)
      // What's due before the next call can be made stays with this turn, so nobody makes that call too early.
      if (!next || next > nextCall) {
        return next
      }
    }
    gate.leave(1)
    await sleep(Math.max(nextCall.getTime() - Date.now(), 0))
    await gate.enter(1)
  }
  return findNextTime(tools.db, destinationId)
}
