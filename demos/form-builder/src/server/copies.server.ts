import { form } from "@schema"
import { addMilliseconds } from "date-fns"
import { and, db, eq, sql } from "void/db"
import { formOf, responseOf } from "../copies/aboutCopy"
import { everyForm } from "../copies/webhookSettings"
import { app } from "./app.server"
import { isAmong } from "./isAmong"
import type { Member } from "./member.server"
import { formType, responseType } from "./recordTypes"
import { answersAmong } from "./responses.server"
import { isManager } from "./roles"

type Destination = Awaited<ReturnType<typeof app.api.webhooks.list>>["destinations"][number]
type DeliveryPage = Awaited<ReturnType<typeof app.api.webhooks.listDeliveries>>
type Delivery = DeliveryPage["deliveries"][number]

/** How many apps or copies are read at a time. */
const pageSize = 100

/** How many pages of copies are looked through at most, so a busy app never takes too long. */
const mostPages = 10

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

/** What an app doesn't have yet of one form or of all, newest first, whether it's on its way or was refused. */
async function notArrivedAt(
  { id: destinationId, pendingCount, failedCount }: Destination,
  formId?: string
): Promise<{ deliveries: Delivery[]; hasMore: boolean }> {
  const about = formId === undefined ? {} : { subjectType: formType, subjectId: formId }
  const deliveries: Delivery[] = []
  // Most apps have everything, and then there's nothing to look for.
  let cursor: string | null | undefined = pendingCount + failedCount > 0 ? undefined : null
  for (let page = 0; page < mostPages && cursor !== null; page++) {
    const found: DeliveryPage = await app.api.webhooks.listDeliveries({
      destinationId,
      status: ["pending", "failed"],
      limit: pageSize,
      ...about,
      ...(cursor ? { cursor } : {})
    })
    deliveries.push(...found.deliveries)
    ;({ cursor } = found)
  }
  return { deliveries, hasMore: cursor !== null }
}

/** Whether something should have arrived by now. A copy that nobody tried to send yet is only on its way. */
const isLate = ({ status, failingSince }: Destination, { lastAttempt }: Delivery) =>
  lastAttempt !== null || failingSince !== null || status !== "enabled"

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
  const troubles = await Promise.all(
    (await appsOf(member.orgId, formId)).map(async (destination) => {
      const { deliveries, hasMore } = await notArrivedAt(destination, formId)
      const missing = deliveries.flatMap((delivery) => {
        const missedForm = formOf(delivery)
        // A test is about no form, and it isn't missed.
        return missedForm !== null && isLate(destination, delivery)
          ? [{ formId: missedForm, responseId: responseOf(delivery) }]
          : []
      })
      return {
        id: destination.id,
        name: nameOf(destination),
        form: destination.metadata?.form ?? null,
        isOff: destination.status !== "enabled",
        missing,
        hasMore
      }
    })
  )
  return troubles.filter(({ isOff, missing }) => isOff || missing.length > 0)
}

/**
 * What's different once someone changes an app, or a copy arrives or doesn't. Open pages ask for it all the time, so it
 * only has what the apps say by themselves.
 */
export async function readCopiesPulse(orgId: string, formId?: string): Promise<unknown> {
  return (await appsOf(orgId, formId)).map(
    ({ id, updatedAt, status, failingSince, pendingCount, failedCount, nextAttemptTime }) => [
      id,
      updatedAt,
      status,
      failingSince,
      pendingCount,
      failedCount,
      nextAttemptTime
    ]
  )
}

/** How an app's copy of one answer is. */
export interface AnswerCopy {
  /** The app's id. */
  id: string
  name: string
  state: "arrived" | "sending" | "missing"
  arrivedAt: Date | null
}

/** Whether the apps have an answer as it is now. Those that never heard of it aren't in here. */
export async function readCopiesOf(
  { orgId }: Pick<Member, "orgId">,
  formId: string,
  responseId: string
): Promise<AnswerCopy[]> {
  const apps = await appsOf(orgId, formId)
  /** Each app's last copy, by the app's id. The newest come first, so that's the first one of each. */
  const last = new Map<string, Delivery>()
  let cursor: string | null | undefined
  for (let page = 0; page < mostPages && cursor !== null && apps.some(({ id }) => !last.has(id)); page++) {
    const found: DeliveryPage = await app.api.webhooks.listSubjectDeliveries({
      orgId,
      subjectType: responseType,
      subjectId: responseId,
      limit: pageSize,
      ...(cursor ? { cursor } : {})
    })
    for (const delivery of found.deliveries) {
      if (!last.has(delivery.destinationId)) {
        last.set(delivery.destinationId, delivery)
      }
    }
    ;({ cursor } = found)
  }
  if (cursor !== null) {
    // An app that hears of less can be behind more copies than were looked through, so it's asked for its own last one.
    await Promise.all(
      apps
        .filter(({ id }) => !last.has(id))
        .map(async ({ id: destinationId }) => {
          const own = { destinationId, subjectType: responseType, subjectId: responseId, limit: 1 }
          const [latest] = (await app.api.webhooks.listDeliveries(own)).deliveries
          if (latest) {
            last.set(destinationId, latest)
          }
        })
    )
  }
  return apps.flatMap((destination) => {
    const delivery = last.get(destination.id)
    if (!delivery) {
      return []
    }
    const { status, lastAttempt } = delivery
    const isThere = status === "delivered"
    const late = isLate(destination, delivery) ? "missing" : "sending"
    return [
      {
        id: destination.id,
        name: nameOf(destination),
        state: isThere ? "arrived" : late,
        arrivedAt: isThere && lastAttempt ? addMilliseconds(lastAttempt.startTime, lastAttempt.durationMs) : null
      }
    ]
  })
}

/** What's known now of an answer or a form that a copy is about. */
export interface CopyNote {
  id: string
  /** What the team sees it called. */
  name: string
  /** An answer's number. */
  number: number | null
  photoUrl: string | null
}

/** What answers and forms are called, for those that are still there. */
export async function readCopyNotes(
  { orgId }: Pick<Member, "orgId">,
  { responseIds, formIds }: { responseIds: readonly string[]; formIds: readonly string[] }
): Promise<CopyNote[]> {
  const [answers, forms] = await Promise.all([
    answersAmong(orgId, responseIds),
    db
      .select({ id: form.id, name: sql<string>`json_extract(${form.draft}, '$.name')` })
      .from(form)
      .where(and(eq(form.orgId, orgId), isAmong(form.id, formIds)))
  ])
  return [
    ...answers.map(({ id, number, summary, files }) => ({
      id,
      name: summary.title,
      number,
      photoUrl: (summary.photo && files[summary.photo]?.url) || null
    })),
    ...forms.map(({ id, name }) => ({ id, name: name || "Untitled form", number: null, photoUrl: null }))
  ]
}
