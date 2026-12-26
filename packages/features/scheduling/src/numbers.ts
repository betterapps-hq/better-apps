// The numbers that keep two changes from taking the same time of someone. Nobody has one twice, so a change that was worked
// out before another one was saved is refused. See docs/tables.md.
import type { Where, WriteOperation } from "better-apps"
import { claim, create, type Draft } from "./change.js"
import { findIn, isPresent, unique, type Engine } from "./engine.js"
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
      draft.ranOut.delete(userId)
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
  // Someone's numbers in one change follow each other, so whoever took the first one has them all.
  if (!draft.numbered.has(userId)) {
    draft.numbered.add(userId)
    claim(draft, attendeeModel, [
      { field: "userId", value: userId },
      { field: "busyNumber", value: busyNumber }
    ])
  }
  return busyNumber
}

/**
 * Takes the next number of everyone whose time was only held, and is theirs for longer now, in an event that goes on
 * without them. Someone who saw that nobody had answered in time, and counts on the time being free, looks again then.
 * The number can be read last here, since what this was decided by is the event, which has a number of its own.
 */
export async function numberKept(draft: Draft): Promise<void> {
  const left = [...draft.kept].filter((userId) => !draft.numbered.has(userId))
  await readNumbers(
    draft,
    left.filter((userId) => !draft.numbers.has(userId))
  )
  takeNextNumbers(draft, left)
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
    waitNumber: null,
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
/** The rows that go in one statement. D1 takes 100 values in it. */
const forgottenAtOnce = 80

/**
 * Keeps the numbers that go with some rows: everyone's last one, since the next has to follow it, and those that were
 * taken lately, since a slower change could still take one that comes free. It has to come after those rows are gone.
 */
export async function keepNumbers({ db, now }: Engine, gone: readonly AttendeeRow[]): Promise<WriteOperation[]> {
  const kept = await findIn<AttendeeRow>(
    db,
    attendeeModel,
    "userId",
    gone.map(({ userId }) => userId).filter(isPresent),
    onlyNumbers
  )
  const last = new Map<string, number>()
  for (const { userId, busyNumber } of [...gone, ...kept]) {
    if (userId !== null && busyNumber !== null) {
      last.set(userId, Math.max(busyNumber, last.get(userId) ?? 0))
    }
  }
  const isNeeded = ({ userId, busyNumber, updatedAt }: AttendeeRow) =>
    busyNumber === last.get(userId ?? "") || updatedAt.getTime() >= now.getTime() - keptFor
  const missing = gone.flatMap((row) =>
    row.userId !== null && row.busyNumber !== null && isNeeded(row) ? [numberRow(row.userId, row.busyNumber, now)] : []
  )
  const old = kept.filter((row) => !isNeeded(row)).map(({ id }) => id)
  return [
    ...pagesOf(old, forgottenAtOnce).map((value) => ({
      type: "deleteMany" as const,
      model: attendeeModel,
      where: [{ field: "id", operator: "in" as const, value }]
    })),
    ...(missing.length > 0 ? [{ type: "createMany" as const, model: attendeeModel, data: missing }] : [])
  ]
}

/**
 * Takes the next number of people whose rows have one already. Those keep it, and the next gets a row of its own. If a
 * row gave its number up, a slower change could take it, without having seen what happened since. One is enough for
 * everything that a change does to someone's time.
 */
export function takeNextNumbers(draft: Draft, userIds: readonly string[]): void {
  const { now } = draft.engine
  const others = unique(userIds).filter((userId) => !draft.numbered.has(userId))
  for (const userId of others) {
    create(draft, attendeeModel, numberRow(userId, takeNumber(draft, userId), now))
  }
  for (const value of pagesOf(others, peopleAtOnce)) {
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
