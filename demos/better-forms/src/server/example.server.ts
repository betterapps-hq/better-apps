import { form, formVersion } from "@schema"
import { db, desc, eq } from "void/db"
import type { FormContent } from "../forms/formContent"
import { filesOf } from "./files.server"
import { formType } from "./recordTypes"
import { siteOrigin } from "./site.server"

/** One of an organization's forms, to show what its brand and domains look like, and how many forms follow them. */
export interface FormExample {
  /** Where its forms are, such as `https://forms.harbor-repair.example.com`. */
  site: string
  /** How many forms there are, and how many of them have the brand's color rather than their own. */
  forms: number
  inBrandColor: number
  /** A published form, the newest in the brand's color if there is one, or `null` before the first. */
  shown: { content: FormContent; coverUrl: string | null; slug: string } | null
}

export async function readExample(orgId: string): Promise<FormExample> {
  const rows = await db
    .select({ id: form.id, slug: form.slug, draft: form.draft, content: formVersion.content })
    .from(form)
    .leftJoin(formVersion, eq(formVersion.id, form.versionId))
    .where(eq(form.orgId, orgId))
    .orderBy(desc(form.createdAt))
  const published = rows.flatMap(({ id, slug, content }) => (slug && content ? [{ id, slug, content }] : []))
  const found = published.find(({ content }) => content.color === null) ?? published[0]
  const [site, files] = await Promise.all([
    siteOrigin(orgId),
    found?.content.coverFileId ? filesOf(formType, [found.id]) : null
  ])
  return {
    site,
    forms: rows.length,
    inBrandColor: rows.filter(({ draft }) => draft.color === null).length,
    shown: found
      ? {
          content: found.content,
          slug: found.slug,
          coverUrl: files?.get(found.id)?.find(({ id }) => id === found.content.coverFileId)?.url ?? null
        }
      : null
  }
}
