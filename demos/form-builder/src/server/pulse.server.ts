import { form, formResponse } from "@schema"
import { and, count, db, eq, max } from "void/db"
import { digestOf } from "./digest"
import type { Member } from "./member.server"

/**
 * What changes when an answer comes in, changes or goes, or when a teammate changes a form. A page that's open asks for
 * this every few seconds, and for its data only when it's different.
 */
export async function readPulse({ orgId }: Pick<Member, "orgId">, formId?: string): Promise<string> {
  const own = and(eq(form.orgId, orgId), formId === undefined ? undefined : eq(form.id, formId))
  const read = await Promise.all([
    db
      .select({
        id: form.id,
        updatedAt: form.updatedAt,
        // These change without the draft, such as when a form is published or closed.
        versionId: form.versionId,
        status: form.status,
        closedAt: form.closedAt,
        closedWords: form.closedWords,
        slug: form.slug
      })
      .from(form)
      .where(own)
      .orderBy(form.id),
    db
      .select({ all: count(), newest: max(formResponse.createdAt), changedAt: max(formResponse.changedAt) })
      .from(formResponse)
      .innerJoin(form, eq(form.id, formResponse.formId))
      .where(own)
  ])
  return digestOf(JSON.stringify(read))
}
