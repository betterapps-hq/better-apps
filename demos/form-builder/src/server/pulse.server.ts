import { form, formResponse } from "@schema"
import { and, count, db, eq, max } from "void/db"
import type { Member } from "./member.server"

/**
 * What changes when an answer comes in, changes or goes, or when a teammate changes a form. A page that's open asks for
 * this every few seconds, and for its data only when it's different.
 */
export async function readPulse({ orgId }: Pick<Member, "orgId">, formId?: string): Promise<string> {
  const own = and(eq(form.orgId, orgId), formId === undefined ? undefined : eq(form.id, formId))
  const [[forms], [answers]] = await Promise.all([
    db
      .select({ all: count(), updatedAt: max(form.updatedAt) })
      .from(form)
      .where(own),
    db
      .select({ all: count(), newest: max(formResponse.createdAt), changedAt: max(formResponse.changedAt) })
      .from(formResponse)
      .innerJoin(form, eq(form.id, formResponse.formId))
      .where(own)
  ])
  return [forms?.all, forms?.updatedAt, answers?.all, answers?.newest, answers?.changedAt].map(Number).join(" ")
}
