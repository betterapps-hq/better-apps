import { form, formResponse } from "@schema"
import type { SubjectRef } from "better-apps"
import { db, eq } from "void/db"
import type { RecordRules } from "./features"
import { brandType, formType } from "./recordTypes"
import { siteOrigin } from "./site.server"

/** The form that something belongs to, or `null` when it isn't there. */
async function findForm({ subjectType, subjectId }: SubjectRef) {
  const columns = { orgId: form.orgId, slug: form.slug, versionId: form.versionId }
  const [found] = await (subjectType === formType
    ? db.select(columns).from(form).where(eq(form.id, subjectId))
    : db
        .select(columns)
        .from(formResponse)
        .innerJoin(form, eq(form.id, formResponse.formId))
        .where(eq(formResponse.id, subjectId)))
  return found ?? null
}

/** What links and files ask about forms, answers and brands. */
export const records: RecordRules = {
  orgOf: async (ref) => (ref.subjectType === brandType ? ref.subjectId : ((await findForm(ref))?.orgId ?? null)),
  isPublic: async (ref) => Boolean((await findForm(ref))?.versionId),
  urlOf: async (ref) => {
    const found = await findForm(ref)
    if (!found?.slug) {
      return "/"
    }
    const page = `${await siteOrigin(found.orgId)}/${found.slug}`
    return ref.subjectType === formType ? page : `${page}/answers/${ref.subjectId}`
  }
}
