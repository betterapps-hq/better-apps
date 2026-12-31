import { form, formAddress, formResponse, formVersion } from "@schema"
import type { Actor } from "better-apps"
import { startOfWeek } from "date-fns"
import { waitUntil } from "void"
import { and, count, db, desc, eq, isNotNull, isNull, sql } from "void/db"
import { describeChanges } from "../forms/describeChanges"
import { newFormContent, readyQuestions, type FormContent } from "../forms/formContent"
import { toSlug, whyNotSlug } from "../forms/slug"
import { whyNotPublish } from "../forms/whyNotPublish"
import { asksName, newQuestionId, type Question, type QuestionKind } from "../questions/question"
import { app } from "./app.server"
import { copyFile, filesOf, keepPictures } from "./files.server"
import { addMainLink } from "./links.server"
import type { Member } from "./member.server"
import { formType } from "./recordTypes"
import { siteOrigin } from "./site.server"
import { startOfToday } from "./timeZone.server"

/** What the server says no with. Its message is for whoever asked. */
export class Refused extends Error {
  override name = "Refused"
}

type FormRow = typeof form.$inferSelect

export type FormStatus = FormRow["status"]

/** What a closed form says until its owner writes something else. */
export const closedWords = "Thank you for all your answers. We aren’t taking any more."

/** One of the organization's forms, for its own people. */
export async function ownForm(member: Actor, formId: string): Promise<FormRow> {
  const [found] = await db
    .select()
    .from(form)
    .where(and(eq(form.id, formId), eq(form.orgId, member.orgId ?? "")))
  if (!found) {
    throw new Refused("That form isn’t there anymore.")
  }
  return found
}

async function versionOf({ versionId }: Pick<FormRow, "versionId">) {
  if (!versionId) {
    return null
  }
  const [found] = await db.select().from(formVersion).where(eq(formVersion.id, versionId))
  return found ?? null
}

/** What a form's events say about it. */
const aboutForm = ({ id, orgId, draft }: FormRow) => ({ orgId, form: { id, name: draft.name || "Untitled form" } })

/** A form in the list on the home page. */
export interface FormSummary {
  id: string
  name: string
  status: FormStatus
  color: string | null
  coverUrl: string | null
  /** Its first questions, for its picture. */
  questions: Question[]
  /** Where people open it, or `null` before it's published. */
  address: string | null
  answers: number
  /** Whether it only asks who someone is, such as a waitlist, so its answers are people. */
  countsPeople: boolean
  answersToday: number
  answersThisWeek: number
  /** How many things people don't see yet. */
  changes: number
  closedAt: Date | null
  updatedAt: Date
}

const isAboutWho = new Set<QuestionKind>(["email", "agreement"])

const answerCount = (since: Date) =>
  sql<number>`sum(case when ${formResponse.createdAt} >= ${since.getTime()} then 1 else 0 end)`

export async function listForms(orgId: string): Promise<FormSummary[]> {
  const today = startOfToday()
  const [rows, counts, origin] = await Promise.all([
    db
      .select({ form, content: formVersion.content })
      .from(form)
      .leftJoin(formVersion, eq(formVersion.id, form.versionId))
      .where(eq(form.orgId, orgId))
      .orderBy(desc(form.createdAt)),
    db
      .select({
        formId: formResponse.formId,
        all: count(),
        today: answerCount(today),
        week: answerCount(startOfWeek(today, { weekStartsOn: 1 }))
      })
      .from(formResponse)
      .innerJoin(form, eq(form.id, formResponse.formId))
      .where(eq(form.orgId, orgId))
      .groupBy(formResponse.formId),
    siteOrigin(orgId)
  ])
  const files = await filesOf(
    formType,
    rows.filter((row) => row.form.draft.coverFileId).map((row) => row.form.id)
  )
  return rows.map(({ form: { draft, slug, ...row }, content }) => {
    const answers = counts.find(({ formId }) => formId === row.id)
    return {
      id: row.id,
      name: draft.name,
      status: row.status,
      color: draft.color,
      coverUrl: files.get(row.id)?.find(({ id }) => id === draft.coverFileId)?.url ?? null,
      questions: readyQuestions(draft).slice(0, 3),
      address: slug ? `${origin}/${slug}` : null,
      answers: answers?.all ?? 0,
      countsPeople: readyQuestions(draft).every((question) => asksName(question) || isAboutWho.has(question.kind)),
      answersToday: Number(answers?.today ?? 0),
      answersThisWeek: Number(answers?.week ?? 0),
      changes: content ? describeChanges(content, draft).length : 0,
      closedAt: row.closedAt,
      updatedAt: row.updatedAt
    }
  })
}

/** A form with everything its own pages show. */
export interface FormDetails {
  id: string
  status: FormStatus
  slug: string | null
  address: string | null
  draft: FormContent
  /** What people see, or `null` before it's published. */
  published: FormContent | null
  publishedAt: Date | null
  closedAt: Date | null
  closedWords: string
  updatedAt: Date
  answers: number
  answersToday: number
  /** Its cover photos' addresses, by file id: the one people see and the one the team is trying. */
  covers: Record<string, string>
}

export async function readForm(member: Member, formId: string): Promise<FormDetails> {
  const row = await ownForm(member, formId)
  const [version, [answers], files, origin] = await Promise.all([
    versionOf(row),
    db
      .select({ all: count(), today: answerCount(startOfToday()) })
      .from(formResponse)
      .where(eq(formResponse.formId, formId)),
    filesOf(formType, [formId]),
    siteOrigin(member.orgId)
  ])
  return {
    id: row.id,
    status: row.status,
    slug: row.slug,
    address: row.slug ? `${origin}/${row.slug}` : null,
    draft: row.draft,
    published: version?.content ?? null,
    publishedAt: version?.publishedAt ?? null,
    closedAt: row.closedAt,
    closedWords: row.closedWords,
    updatedAt: row.updatedAt,
    answers: answers?.all ?? 0,
    answersToday: Number(answers?.today ?? 0),
    covers: Object.fromEntries((files.get(formId) ?? []).map(({ id, url }) => [id, url]))
  }
}

export async function createForm(member: Member, content: Partial<FormContent>): Promise<string> {
  const id = crypto.randomUUID()
  const now = new Date()
  await db.insert(form).values({
    id,
    orgId: member.orgId,
    createdBy: member.userId,
    status: "draft",
    draft: newFormContent(content),
    closedWords,
    lastNumber: 0,
    createdAt: now,
    updatedAt: now
  })
  return id
}

/** Gives every question an id of its own, so a copy's answers never mix with the first form's. */
function withNewIds(content: FormContent): FormContent {
  const ids = new Map(content.questions.map(({ id }) => [id, newQuestionId()]))
  return {
    ...content,
    questions: content.questions.map((question) => ({ ...question, id: ids.get(question.id)! })),
    thanks: {
      ...content.thanks,
      title: content.thanks.title.replace(/\{(q_[a-z0-9]+)\}/g, (token, id: string) =>
        ids.has(id) ? `{${ids.get(id)}}` : token
      )
    }
  }
}

export async function duplicateForm(member: Member, formId: string): Promise<string> {
  const { draft } = await ownForm(member, formId)
  const name = `${draft.name || "Untitled form"} (copy)`.slice(0, 100)
  const id = await createForm(member, { ...withNewIds(draft), name, coverFileId: null })
  const cover = (await filesOf(formType, [formId])).get(formId)?.find((file) => file.id === draft.coverFileId)
  if (cover) {
    const coverFileId = await copyFile(member, cover, formType, id)
    const copy = await ownForm(member, id)
    await saveDraft(member, id, { ...copy.draft, coverFileId }, copy.updatedAt)
  }
  return id
}

const changedMeanwhile = "Someone else changed this form while you had it open. Reload the page to see their changes."

/** Whether a form is still as it was read, so what's saved now overwrites nothing that someone else just did. */
const isAsRead = ({ id, updatedAt, versionId, status }: FormRow) =>
  and(
    eq(form.id, id),
    eq(form.updatedAt, updatedAt),
    eq(form.status, status),
    versionId ? eq(form.versionId, versionId) : isNull(form.versionId)
  )

/** Takes away the covers that neither people nor the team see anymore, such as the one that was just `replaced`. */
async function keepCovers(formId: string, replaced: string | null | undefined): Promise<void> {
  const [now] = await db.select().from(form).where(eq(form.id, formId))
  if (now) {
    const version = await versionOf(now)
    await keepPictures(formType, formId, [now.draft.coverFileId, version?.content.coverFileId], replaced)
  }
}

/** Saves what the team is working on. `basedOn` is when it was saved last, so nobody overwrites someone else's work. */
export async function saveDraft(member: Member, formId: string, draft: FormContent, basedOn: Date): Promise<Date> {
  const row = await ownForm(member, formId)
  const now = new Date(Math.max(Date.now(), basedOn.getTime() + 1))
  const saved =
    row.updatedAt.getTime() === basedOn.getTime()
      ? await db
          .update(form)
          .set({ draft, updatedAt: now })
          .where(and(eq(form.id, formId), eq(form.updatedAt, basedOn)))
          .returning({ id: form.id })
      : []
  if (saved.length === 0) {
    throw new Refused(changedMeanwhile)
  }
  if (row.draft.coverFileId !== draft.coverFileId) {
    await keepCovers(formId, row.draft.coverFileId)
  }
  return now
}

/** An address that none of the organization's forms has or had, such as `volunteer-2`. */
async function freeSlug(orgId: string, name: string): Promise<string> {
  const words = toSlug(name)
  const base = whyNotSlug(words) ? `form-${words}`.replace(/-$/, "") : words
  const taken = new Set(
    (await db.select({ slug: formAddress.slug }).from(formAddress).where(eq(formAddress.orgId, orgId))).map(
      ({ slug }) => slug
    )
  )
  let slug = base
  for (let next = 2; taken.has(slug); next += 1) {
    slug = `${base}-${next}`
  }
  return slug
}

/** Shows people what the team has now. The first time also gives the form its address, from its name. */
export async function publishForm(member: Member, formId: string): Promise<void> {
  const row = await ownForm(member, formId)
  const missing = whyNotPublish(row.draft)
  if (missing) {
    throw new Refused(missing.words)
  }
  const last = await versionOf(row)
  const slug = row.slug ?? (await freeSlug(member.orgId, row.draft.name))
  const now = new Date()
  const versionId = crypto.randomUUID()
  const isPublished = await app.emit("form.published", aboutForm(row), {
    batch: [
      db
        .update(form)
        .set({ versionId, status: row.status === "closed" ? "closed" : "open", ...(row.slug ? {} : { slug }) })
        .where(isAsRead(row)),
      db.insert(formVersion).values({
        id: versionId,
        formId,
        number: (last?.number ?? 0) + 1,
        content: row.draft,
        publishedAt: now,
        publishedBy: member.userId
      }),
      // If another form took the address meanwhile, nothing is saved, so an address never opens the wrong form.
      ...(row.slug ? [] : [db.insert(formAddress).values({ orgId: member.orgId, slug, formId })])
    ],
    actor: member,
    waitUntil
  })
  if (!isPublished) {
    throw new Refused(changedMeanwhile)
  }
  await keepCovers(formId, last?.content.coverFileId)
  if (!last) {
    await addMainLink(member, formId, slug)
  }
}

/** Goes back to what people see. */
export async function dropChanges(member: Member, formId: string): Promise<void> {
  const row = await ownForm(member, formId)
  const version = await versionOf(row)
  if (version) {
    const dropped = await db
      .update(form)
      .set({ draft: version.content, updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) })
      .where(isAsRead(row))
      .returning({ id: form.id })
    if (dropped.length === 0) {
      throw new Refused(changedMeanwhile)
    }
    await keepCovers(formId, row.draft.coverFileId)
  }
}

/** Stops taking answers. People read `words` instead of the form. */
export async function closeForm(member: Member, formId: string, words: string): Promise<void> {
  const row = await ownForm(member, formId)
  await app.emit("form.closed", aboutForm(row), {
    batch: [
      db
        .update(form)
        .set({ status: "closed", closedAt: new Date(), closedWords: words })
        .where(and(eq(form.id, formId), eq(form.status, "open")))
    ],
    actor: member,
    waitUntil
  })
}

export async function openForm(member: Member, formId: string): Promise<void> {
  await ownForm(member, formId)
  await db
    .update(form)
    .set({ status: "open", closedAt: null })
    .where(and(eq(form.id, formId), isNotNull(form.versionId)))
}

export async function saveClosedWords(member: Member, formId: string, words: string): Promise<void> {
  await ownForm(member, formId)
  await db.update(form).set({ closedWords: words }).where(eq(form.id, formId))
}

/** Gives a form another address. The ones it had keep working. */
export async function changeAddress(member: Member, formId: string, slug: string): Promise<void> {
  await ownForm(member, formId)
  const wrong = whyNotSlug(slug)
  if (wrong) {
    throw new Refused(wrong)
  }
  const [taken] = await db
    .select()
    .from(formAddress)
    .where(and(eq(formAddress.orgId, member.orgId), eq(formAddress.slug, slug)))
  if (taken && taken.formId !== formId) {
    throw new Refused("Another of your forms has that address, or had it before.")
  }
  await db.batch([
    db.update(form).set({ slug }).where(eq(form.id, formId)),
    ...(taken ? [] : [db.insert(formAddress).values({ orgId: member.orgId, slug, formId })])
  ])
}

/** Deletes a form with its answers. Their photos, private links and copies on their way go right after. */
export async function deleteForm(member: Member, formId: string): Promise<void> {
  const { orgId } = await ownForm(member, formId)
  const responses = await db.select({ id: formResponse.id }).from(formResponse).where(eq(formResponse.formId, formId))
  await app.emit(
    "form.deleted",
    { orgId, form: { id: formId }, responseIds: responses.map(({ id }) => id) },
    { batch: [db.delete(form).where(eq(form.id, formId))], actor: member, waitUntil }
  )
}
