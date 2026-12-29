import { formEvent, formResponse } from "@schema"
import type { BetterAppsEvent } from "better-apps"
import { subDays } from "date-fns"
import { and, db, eq, lt } from "void/db"
import { daysOfCopies } from "../copies/webhookSettings"
import type { FormEvent, ResponseEvent } from "./events"

/** The number of an answer that's still there. */
async function numberOf(responseId: string): Promise<number | null> {
  const [found] = await db
    .select({ number: formResponse.number })
    .from(formResponse)
    .where(eq(formResponse.id, responseId))
  return found?.number ?? null
}

/** Writes down what an event is about, before any copy of it goes out. */
export async function noteEvent({
  id,
  data,
  createdAt
}: BetterAppsEvent<FormEvent & Partial<Pick<ResponseEvent, "response"> & { number: number }>>): Promise<void> {
  const { orgId, form, response, number } = data
  await db.batch([
    db
      .insert(formEvent)
      .values({
        id,
        orgId,
        formId: form.id,
        responseId: response?.id ?? null,
        number: number ?? (response ? await numberOf(response.id) : null),
        title: response?.title ?? form.name,
        createdAt
      })
      .onConflictDoNothing(),
    // The log of copies has nothing that's older.
    db
      .delete(formEvent)
      .where(and(eq(formEvent.orgId, orgId), lt(formEvent.createdAt, subDays(createdAt, daysOfCopies + 1))))
  ])
}
