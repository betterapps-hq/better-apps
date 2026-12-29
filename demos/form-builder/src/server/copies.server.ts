import { formEvent } from "@schema"
import { addMilliseconds } from "date-fns"
import { and, db, desc, eq } from "void/db"
import { everyForm } from "../copies/webhookSettings"
import { app } from "./app.server"
import { isAmong } from "./isAmong"
import type { Member } from "./member.server"
import { photosOf } from "./responses.server"
import { isManager } from "./roles"

type Destination = Awaited<ReturnType<typeof app.api.webhooks.list>>["destinations"][number]
type Delivery = Awaited<ReturnType<typeof app.api.webhooks.listDeliveries>>["deliveries"][number]
type Note = typeof formEvent.$inferSelect

/** How many of an app's copies are looked at. With more, there are at least this many. */
const mostCounted = 100

/** What an app without a name of its own is called. */
const nameOf = ({ description, url }: Pick<Destination, "description" | "url">) =>
  description || (url ? new URL(url).host : "Cloudflare queue")

/** The apps that get copies of a form's answers, or of any form's. */
async function appsOf(orgId: string, formId?: string): Promise<Destination[]> {
  const metadata = formId === undefined ? {} : { metadata: { form: [formId, everyForm] } }
  const found: Destination[] = []
  let cursor: string | null | undefined
  do {
    const page = await app.api.webhooks.list({ orgId, ...metadata, limit: mostCounted, ...(cursor ? { cursor } : {}) })
    found.push(...page.destinations)
    cursor = page.cursor
  } while (cursor)
  return found
}

/** What apps don't have yet, whether it's on its way or was refused. */
const notArrivedAt = (apps: readonly Destination[]) =>
  Promise.all(
    apps.map(async (destination) => {
      const { deliveries, cursor } = await app.api.webhooks.listDeliveries({
        destinationId: destination.id,
        status: ["pending", "failed"],
        limit: mostCounted
      })
      return { destination, deliveries, hasMore: cursor !== null }
    })
  )

/** Whether something should have arrived by now. A copy that nobody tried to send yet is only on its way. */
const isLate = ({ status, failingSince }: Destination, { lastAttempt }: Delivery) =>
  lastAttempt !== null || failingSince !== null || status !== "enabled"

/** What events were about, for those that aren't tests. */
async function readNotes(orgId: string, eventIds: readonly string[]): Promise<Map<string, Note>> {
  const notes =
    eventIds.length > 0
      ? await db
          .select()
          .from(formEvent)
          .where(and(eq(formEvent.orgId, orgId), isAmong(formEvent.id, eventIds)))
      : []
  return new Map(notes.map((note) => [note.id, note]))
}

/** An app that misses something, or that gets nothing at all until someone turns it on. */
export interface CopyTrouble {
  /** The app's id. */
  id: string
  name: string
  /** The form whose answers it gets, or `everyForm`. One that's not for a form gets nothing. */
  form: string | null
  isOff: boolean
  /** What hasn't arrived there. */
  missing: { formId: string; responseId: string | null }[]
  /** Whether there's more than what's in `missing`. */
  hasMore: boolean
}

/** Which apps miss something, of one form or of all of them. Only whoever manages them hears of it. */
export async function readTroubles(member: Member, formId?: string): Promise<CopyTrouble[]> {
  if (!isManager(member)) {
    return []
  }
  const late = (await notArrivedAt(await appsOf(member.orgId, formId))).map((each) => ({
    ...each,
    deliveries: each.deliveries.filter((delivery) => isLate(each.destination, delivery))
  }))
  const notes = await readNotes(
    member.orgId,
    late.flatMap(({ deliveries }) => deliveries.map(({ event }) => event.id))
  )
  return late.flatMap(({ destination, deliveries, hasMore }) => {
    const missing = deliveries.flatMap(({ event }) => {
      const note = notes.get(event.id)
      return note && (formId === undefined || note.formId === formId)
        ? [{ formId: note.formId, responseId: note.responseId }]
        : []
    })
    const isOff = destination.status !== "enabled"
    return missing.length > 0 || isOff
      ? [
          {
            id: destination.id,
            name: nameOf(destination),
            form: destination.metadata?.form ?? null,
            isOff,
            missing,
            hasMore
          }
        ]
      : []
  })
}

/** What's different once someone changes an app, or a copy arrives or doesn't. */
export async function readCopiesPulse(orgId: string, formId?: string): Promise<unknown> {
  return (await notArrivedAt(await appsOf(orgId, formId))).map(({ destination, deliveries }) => [
    destination.id,
    destination.updatedAt,
    destination.status,
    destination.failingSince,
    deliveries.map(({ id, status, lastAttempt }) => [id, status, lastAttempt?.startTime])
  ])
}

/** How an app's copy of one answer is. */
export interface AnswerCopy {
  /** The app's id. */
  id: string
  name: string
  state: "arrived" | "sending" | "missing"
  arrivedAt: Date | null
}

/** How many copies after an event was sent are looked at for its own, since others can go out at the same moment. */
const nearby = 20

/** Whether the apps have an answer as it is now. Those that don't hear of it aren't in here. */
export async function readCopiesOf(
  { orgId }: Pick<Member, "orgId">,
  formId: string,
  responseId: string
): Promise<AnswerCopy[]> {
  const [apps, notes] = await Promise.all([
    appsOf(orgId, formId),
    db
      .select()
      .from(formEvent)
      .where(and(eq(formEvent.orgId, orgId), eq(formEvent.responseId, responseId)))
      .orderBy(desc(formEvent.createdAt))
  ])
  // An app hears of every change or of none, so its last copy is of the last change or of when the answer came in.
  const sent = [...new Set([notes[0], notes.at(-1)])].filter((note) => note !== undefined)
  const copies = await Promise.all(
    apps.map(async (destination) => {
      for (const { id: eventId, createdAt } of sent) {
        const { deliveries } = await app.api.webhooks.listDeliveries({
          destinationId: destination.id,
          from: createdAt,
          direction: "asc",
          limit: nearby
        })
        const delivery = deliveries.find(({ event }) => event.id === eventId)
        if (delivery) {
          return { destination, delivery }
        }
      }
      return null
    })
  )
  return copies
    .filter((copy) => copy !== null)
    .map(({ destination, delivery }) => {
      const { status, lastAttempt } = delivery
      const isThere = status === "delivered"
      const late = isLate(destination, delivery) ? "missing" : "sending"
      return {
        id: destination.id,
        name: nameOf(destination),
        state: isThere ? "arrived" : late,
        arrivedAt: isThere && lastAttempt ? addMilliseconds(lastAttempt.startTime, lastAttempt.durationMs) : null
      }
    })
}

/** What a copy is of. */
export interface CopyNote {
  /** The event's id, which the log of copies has. */
  id: string
  formId: string
  responseId: string | null
  number: number | null
  title: string
  photoUrl: string | null
}

/** What copies are of, by the ids of their events. Tests aren't of anything, so they aren't in here. */
export async function readCopyNotes(
  { orgId }: Pick<Member, "orgId">,
  eventIds: readonly string[]
): Promise<CopyNote[]> {
  const notes = [...(await readNotes(orgId, eventIds)).values()]
  const photos = await photosOf([...new Set(notes.flatMap(({ responseId }) => responseId ?? []))])
  return notes.map(({ id, formId, responseId, number, title }) => ({
    id,
    formId,
    responseId,
    number,
    title,
    photoUrl: (responseId && photos.get(responseId)) || null
  }))
}
