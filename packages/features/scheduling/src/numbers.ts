// The numbers that keep two changes from taking the same time of someone. Nobody has one twice, so a change that was worked
// out before another one was saved is refused. See docs/tables.md.
import type { Where } from "better-apps"
import { claim, create, type Draft } from "./change.js"
import { unique } from "./engine.js"
import { pagesOf } from "./pagesOf.js"
import { attendeeModel, type AttendeeRow } from "./schema.js"

/** Reads the last number of everyone whose time a change sets. It has to come before what the change is decided by. */
export async function readNumbers(draft: Draft, userIds: readonly string[]): Promise<void> {
  const { db } = draft.engine
  await Promise.all(
    unique(userIds).map(async (userId) => {
      const [last] = await db.findMany<Pick<AttendeeRow, "busyNumber">>({
        model: attendeeModel,
        where: [
          { field: "userId", value: userId },
          { field: "busyNumber", operator: "ne", value: null }
        ],
        sortBy: { field: "busyNumber", direction: "desc" },
        limit: 1,
        select: ["busyNumber"]
      })
      draft.numbers.set(userId, last?.busyNumber ?? 0)
    })
  )
}

/** Someone's next number, for the row that says when they're busy. */
export function takeNumber(draft: Draft, userId: string): number {
  const last = draft.numbers.get(userId)
  if (last === undefined) {
    throw new Error("A number was taken before it was read.")
  }
  const busyNumber = last + 1
  draft.numbers.set(userId, busyNumber)
  claim(draft, attendeeModel, [
    { field: "userId", value: userId },
    { field: "busyNumber", value: busyNumber }
  ])
  return busyNumber
}

/** When a row that only keeps a number is. It isn't at any time, and an index finds them all by it. */
const noTime = new Date("2000-01-01T00:00:00Z")

/** Finds the rows that only keep a number. */
export const onlyNumbers: Where[] = [
  { field: "startTime", value: noTime },
  { field: "eventId", value: null }
]

/** A row that only keeps a number. */
export function numberRow(userId: string, busyNumber: number, now: Date): AttendeeRow {
  return {
    id: crypto.randomUUID(),
    eventId: null,
    bookingId: null,
    orgId: "",
    startTime: noTime,
    eventTypeId: null,
    role: "host",
    status: "cancelled",
    userId,
    email: null,
    answer: null,
    comment: null,
    proposedStartTime: null,
    proposedEndTime: null,
    answeredAt: null,
    requestId: null,
    answerBy: null,
    reason: null,
    endedBy: null,
    endedById: null,
    attended: null,
    busyFrom: null,
    busyTo: null,
    busyNumber,
    createdAt: now,
    updatedAt: now
  }
}

/** How long a number is kept once there are later ones. No call that read the one before it takes this long. */
const keptFor = 60 * 60_000
const peopleAtOnce = 50

/**
 * Takes the next number of people whose rows have one already. Those keep it, and the next gets a row of its own. If a
 * row gave its number up, a slower change could take it, without having seen what happened since.
 */
export function takeNextNumbers(draft: Draft, userIds: readonly string[]): void {
  const { now } = draft.engine
  for (const userId of userIds) {
    create(draft, attendeeModel, numberRow(userId, takeNumber(draft, userId), now))
  }
  for (const value of pagesOf(unique(userIds), peopleAtOnce)) {
    draft.first.push({
      type: "deleteMany",
      model: attendeeModel,
      where: [
        { field: "userId", operator: "in", value },
        ...onlyNumbers,
        { field: "createdAt", operator: "lt", value: new Date(now.getTime() - keptFor) }
      ]
    })
  }
}
