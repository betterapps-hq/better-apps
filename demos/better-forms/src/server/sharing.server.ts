import { formResponse } from "@schema"
import { count, db, eq } from "void/db"
import { env } from "void/env"
import { ownForm } from "./forms.server"
import { linkAddress } from "./linkAddress"
import type { Member } from "./member.server"
import { appUrl } from "./url"

/** What every short link starts with, before `/s/`. */
export const shortLinksOrigin: string = linkAddress(appUrl, env.FORMS_ZONE).baseUrl

/** How many answers came by each short link, by its code, and how many by the form's address. */
export async function countSources(
  member: Member,
  formId: string
): Promise<{ byLink: Record<string, number>; direct: number }> {
  await ownForm(member, formId)
  const rows = await db
    .select({ via: formResponse.via, answers: count() })
    .from(formResponse)
    .where(eq(formResponse.formId, formId))
    .groupBy(formResponse.via)
  return {
    byLink: Object.fromEntries(rows.flatMap(({ via, answers }) => (via ? [[via, answers]] : []))),
    direct: rows.find(({ via }) => via === null)?.answers ?? 0
  }
}
