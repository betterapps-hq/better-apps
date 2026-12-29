import { form, formEvent } from "@schema"
import { addMilliseconds, isBefore } from "date-fns"
import { and, db, desc, eq, sql } from "void/db"
import { everyForm } from "../copies/webhookSettings"
import { app } from "./app.server"
import { isAmong } from "./isAmong"
import type { Member } from "./member.server"
import { photosOf } from "./responses.server"
import { isManager } from "./roles"

type Destination = Awaited<ReturnType<typeof app.api.webhooks.list>>["destinations"][number]
type Delivery = Awaited<ReturnType<typeof app.api.webhooks.listDeliveries>>["deliveries"][number]
type Note = typeof formEvent.$inferSelect

/** How many of an app's copies are read at a time. */
const pageSize = 100

/** How many pages of them are looked through at most, so a busy app never takes too long. */
const mostPages = 10

/** How many changes of an answer are looked at one by one, before the time from when it came in. */
const mostChanges = 10

/** What an app without a name of its own is called. */
const nameOf = ({ description, url }: Pick<Destination, "description" | "url">) =>
  description || (url ? new URL(url).host : "Cloudflare queue")

/** The apps that get copies of a form's answers, or of any form's. */
async function appsOf(orgId: string, formId?: string): Promise<Destination[]> {
  const metadata = formId === undefined ? {} : { metadata: { form: [formId, everyForm] } }
  const found: Destination[] = []
  let cursor: string | null | undefined
  do {
    const page = await app.api.webhooks.list({ orgId, ...metadata, limit: pageSize, ...(cursor ? { cursor } : {}) })
    found.push(...page.destinations)
    cursor = page.cursor
  } while (cursor)
  return found
}

/** What apps don't have yet, newest first, whether it's on its way or was refused. */
const notArrivedAt = (apps: readonly Destination[], pages: number) =>
  Promise.all(
    apps.map(async (destination) => {
      const deliveries: Delivery[] = []
      let cursor: string | null = null
      for (let page = 0; page < pages && (page === 0 || cursor); page++) {
        const found: Awaited<ReturnType<typeof app.api.webhooks.listDeliveries>> =
          await app.api.webhooks.listDeliveries({
            destinationId: destination.id,
            status: ["pending", "failed"],
            limit: pageSize,
            ...(cursor ? { cursor } : {})
          })
        deliveries.push(...found.deliveries)
        ;({ cursor } = found)
      }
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
  // What one form misses can be behind a lot that others do.
  const late = (await notArrivedAt(await appsOf(member.orgId, formId), mostPages)).map((each) => ({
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

/**
 * What's different once someone changes an app, or a copy arrives or doesn't. Open pages ask for it all the time, so it
 * only has the newest of what's missing.
 */
export async function readCopiesPulse(orgId: string, formId?: string): Promise<unknown> {
  return (await notArrivedAt(await appsOf(orgId, formId), 1)).map(({ destination, deliveries }) => [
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

/** The last copy of these events that went to an app in a while, by the order they're in. */
async function findCopy(
  destination: Destination,
  notes: readonly Note[],
  between: { from: Date; to?: Date }
): Promise<Delivery | null> {
  let cursor: string | null = null
  for (let page = 0; page < mostPages; page++) {
    const found: Awaited<ReturnType<typeof app.api.webhooks.listDeliveries>> = await app.api.webhooks.listDeliveries({
      destinationId: destination.id,
      ...between,
      direction: "asc",
      limit: pageSize,
      ...(cursor ? { cursor } : {})
    })
    const [copy] = notes.flatMap(({ id }) => found.deliveries.filter(({ event }) => event.id === id))
    if (copy || !found.cursor) {
      return copy ?? null
    }
    ;({ cursor } = found)
  }
  return null
}

/**
 * An app's last copy of an answer, by what happened to that, newest first. The log can't be asked for it, and which
 * changes an app hears of can be changed, so this looks from each change until the one after it.
 */
async function findLastCopy(destination: Destination, notes: readonly Note[]): Promise<Delivery | null> {
  const until: { to?: Date } = {}
  for (const { createdAt } of [...notes.slice(0, mostChanges), ...notes.slice(mostChanges).slice(-1)]) {
    // An app only gets what happens once it's there.
    if (isBefore(until.to ?? createdAt, destination.createdAt)) {
      return null
    }
    const copy = await findCopy(destination, notes, { from: createdAt, ...until })
    if (copy) {
      return copy
    }
    until.to = createdAt
  }
  return null
}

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
  const copies = await Promise.all(
    apps.map(async (destination) => {
      const delivery = await findLastCopy(destination, notes)
      return delivery && { destination, delivery }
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
  /** What the form is called now, or `null` once it's deleted. */
  formName: string | null
  responseId: string | null
  number: number | null
  title: string
  photoUrl: string | null
}

/** What forms are called, for those that are still there. */
async function namesOf(orgId: string, formIds: readonly string[]): Promise<Map<string, string>> {
  const rows =
    formIds.length > 0
      ? await db
          .select({ id: form.id, name: sql<string>`json_extract(${form.draft}, '$.name')` })
          .from(form)
          .where(and(eq(form.orgId, orgId), isAmong(form.id, formIds)))
      : []
  return new Map(rows.map(({ id, name }) => [id, name || "Untitled form"]))
}

/** What copies are of, by the ids of their events. Tests aren't of anything, so they aren't in here. */
export async function readCopyNotes(
  { orgId }: Pick<Member, "orgId">,
  eventIds: readonly string[]
): Promise<CopyNote[]> {
  const notes = [...(await readNotes(orgId, eventIds)).values()]
  const [photos, names] = await Promise.all([
    photosOf([...new Set(notes.flatMap(({ responseId }) => responseId ?? []))]),
    namesOf(orgId, [...new Set(notes.map(({ formId }) => formId))])
  ])
  return notes.map(({ id, formId, responseId, number, title }) => ({
    id,
    formId,
    formName: names.get(formId) ?? null,
    responseId,
    number,
    title,
    photoUrl: (responseId && photos.get(responseId)) || null
  }))
}
