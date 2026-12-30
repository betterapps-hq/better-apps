import { btapShortLinksLink } from "@schema"
import { db, eq } from "void/db"
import { linkNotes } from "../links/linkNotes"
import { app } from "./app.server"
import type { Member } from "./member.server"
import { formType } from "./recordTypes"

/** The names the team gave to a form's short links, by their code. */
export async function linkNames(formId: string): Promise<Map<string, string>> {
  const { links } = await app.api.shortLinks.list({ subjectType: formType, subjectId: formId, limit: 50 })
  return new Map(
    links.flatMap(({ code, metadata }) =>
      code ? [[code, linkNotes.safeParse(metadata).data?.name ?? code] as const] : []
    )
  )
}

/** Whether no link has an ending yet. Every organization's links share one domain. */
export async function isEndingFree(code: string): Promise<boolean> {
  const [taken] = await db
    .select({ id: btapShortLinksLink.id })
    .from(btapShortLinksLink)
    .where(eq(btapShortLinksLink.code, code.toLowerCase()))
  return !taken
}

/** Gives a form its first short link, which ends like its address if nobody has that ending yet. */
export async function addMainLink(member: Member, formId: string, slug: string): Promise<void> {
  await app.api.shortLinks.create(
    {
      ...((await isEndingFree(slug)) ? { code: slug } : {}),
      target: { subjectType: formType, subjectId: formId },
      owner: "org",
      metadata: { name: "Main short link" }
    },
    { actor: member }
  )
}
