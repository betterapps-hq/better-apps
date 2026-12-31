import { form, formAddress, formVersion, btapShortLinksLink } from "@schema"
import { and, db, eq } from "void/db"
import type { FormContent } from "../forms/formContent"
import { readBrand, type Brand } from "./brand.server"
import { filesOf } from "./files.server"
import { formType } from "./recordTypes"
import { findSite } from "./site.server"

/** Whose form it is, as people see it. */
export type FormBrand = Pick<Brand, "name" | "color" | "logoUrl" | "contactEmail" | "privacyUrl">

/** A form as anyone sees it. */
export interface PublicForm {
  id: string
  /** The one that was published, which an answer is given to. */
  versionId: string
  slug: string
  isOpen: boolean
  /** Without its questions while it's closed, since nobody can answer them. */
  content: FormContent
  coverUrl: string | null
  brand: FormBrand
  /** What it says while it's closed. */
  closedWords: string
}

const shownBrand = ({ name, color, logoUrl, contactEmail, privacyUrl }: Brand): FormBrand => ({
  name,
  color,
  logoUrl,
  contactEmail,
  privacyUrl
})

/** Whose forms are on an address, for a page without a form on it. */
export async function readSite(site: string): Promise<FormBrand | null> {
  const owner = await findSite(site)
  return owner && shownBrand(await readBrand(owner.id))
}

/** Whose link a code was, and which form it opened, so its page can say who to ask. */
export async function readLinkOwner(code: string): Promise<{ brand: FormBrand; formName: string } | null> {
  const [found] = await db
    .select({ orgId: form.orgId, content: formVersion.content })
    .from(btapShortLinksLink)
    .innerJoin(form, eq(form.id, btapShortLinksLink.subjectId))
    .innerJoin(formVersion, eq(formVersion.id, form.versionId))
    .where(and(eq(btapShortLinksLink.code, code), eq(btapShortLinksLink.subjectType, formType)))
  return found ? { brand: shownBrand(await readBrand(found.orgId)), formName: found.content.name } : null
}

/** Reads the published form at an address. One that moved gives back its new `slug`. */
export async function readPublicForm(site: string, slug: string): Promise<PublicForm | null> {
  const owner = await findSite(site)
  if (!owner) {
    return null
  }
  const [found] = await db
    .select({ form, content: formVersion.content })
    .from(formAddress)
    .innerJoin(form, eq(form.id, formAddress.formId))
    .innerJoin(formVersion, eq(formVersion.id, form.versionId))
    .where(and(eq(formAddress.orgId, owner.id), eq(formAddress.slug, slug)))
  if (!found) {
    return null
  }
  const { id, versionId, slug: current, status, closedWords } = found.form
  const isOpen = status === "open"
  const [brand, files] = await Promise.all([readBrand(owner.id), filesOf(formType, [id])])
  return {
    id,
    versionId: versionId!,
    slug: current ?? slug,
    isOpen,
    content: isOpen ? found.content : { ...found.content, questions: [] },
    coverUrl: files.get(id)?.find((file) => file.id === found.content.coverFileId)?.url ?? null,
    brand: shownBrand(brand),
    closedWords
  }
}
