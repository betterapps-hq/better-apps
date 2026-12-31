import { chunk, delay } from "@buildkitgg/typescript-utils"
import {
  demoSeed,
  btapDomainsDomain,
  form,
  formAddress,
  formAnswer,
  formAnswerChange,
  formResponse,
  formVersion,
  invitation,
  member,
  organization,
  user
} from "@schema"
import type { Actor } from "better-apps"
import { addDays, subDays, subHours, subMilliseconds } from "date-fns"
import { waitUntil } from "void"
import { and, db, eq, inArray, isNull, lt, or } from "void/db"
import { env } from "void/env"
import { answerWords } from "../answers/words"
import type { FormContent } from "../forms/formContent"
import { app, hasLocalDomains, restoreLocalDomains } from "../server/app.server"
import { auth } from "../server/auth.server"
import { saveBrand } from "../server/brand.server"
import { addDraft, addFile } from "../server/files.server"
import { closedWords } from "../server/forms.server"
import { optimizeDatabase } from "../server/optimizeDatabase.server"
import { brandType, formType, responseType } from "../server/recordTypes"
import { demoPassword, demoPeople } from "./demoPeople"
import * as sample from "./sampleAnswers"
import type { SampleAnswer } from "./sampleAnswers"
import { choirForm, sampleForms, withChanges } from "./sampleForms"
import { sampleLogos } from "./sampleLogos"
import { samplePhoto } from "./samplePhotos"

/** Whether the sample café and its accounts are on: in development, and where `FORMS_DEMO` says so. */
export const isDemo = import.meta.env.DEV || env.FORMS_DEMO

const cafe = { name: "Harbor Repair Café", slug: "harbor-repair" }
const choir = { name: "Dockside Choir", slug: "dockside-choir" }

/** Someone in the café without a sample account of their own on the sign-in page. */
const another = { name: "Rosa Silva", email: "rosa@example.com", role: "member" }

/** How often whatever adds the café says that it still does, and how long after the last time it's gone. */
const [beat, silence] = [1000, 15_000]

let isReady = false

/**
 * Waits until the sample café is in the database, so nobody sees half of it. Whoever comes first adds it.
 *
 * Each request looks in the database for itself, and none waits for another one's promise. Cloudflare can end what a
 * request does once its visitor leaves, and then that promise never settles.
 */
export async function demoReady(): Promise<void> {
  while (!isReady) {
    if (!isDemo || (await hasCafe())) {
      const organizations = await db.select({ id: organization.id }).from(organization)
      await restoreLocalDomains(organizations.map(({ id }) => id))
      isReady = true
    } else {
      await delay(250)
    }
  }
}

/** Whether the café is there. Adds it, unless something else is doing that. */
async function hasCafe(): Promise<boolean> {
  const now = new Date()
  const goneBefore = subMilliseconds(now, silence)
  const [seed] = await db.select().from(demoSeed)
  if (seed?.finishedAt) {
    return true
  }
  const [claimed] = await db
    .insert(demoSeed)
    .values({ id: "cafe", startedAt: now, aliveAt: now })
    .onConflictDoUpdate({
      target: demoSeed.id,
      set: { startedAt: now, aliveAt: now },
      setWhere: and(isNull(demoSeed.finishedAt), or(isNull(demoSeed.aliveAt), lt(demoSeed.aliveAt, goneBefore)))
    })
    .returning()
  if (!claimed) {
    return false
  }
  const adding = addSamples({ isHalfThere: seed !== undefined })
  // Goes on when this visitor leaves. What goes wrong is told to whoever waits below.
  waitUntil(adding.catch(() => undefined))
  await adding
  return true
}

async function addSamples({ isHalfThere }: { isHalfThere: boolean }): Promise<void> {
  const beating = setInterval(async () => {
    await db.update(demoSeed).set({ aliveAt: new Date() }).where(eq(demoSeed.id, "cafe"))
  }, beat)
  try {
    if (isHalfThere) {
      await clearSamples()
    }
    const people = new Map<string, string>()
    for (const { name, email } of [...demoPeople, another]) {
      const added = await auth.api.signUpEmail({ body: { name, email, password: demoPassword } })
      people.set(email, added.user.id)
    }
    await addCafe(people)
    await addChoir(people)
    await optimizeDatabase()
    await db.update(demoSeed).set({ finishedAt: new Date() }).where(eq(demoSeed.id, "cafe"))
  } catch (error) {
    console.error("The sample café couldn’t be added", error)
    await clearSamples()
    // The next request starts over.
    await db.delete(demoSeed)
    throw error
  } finally {
    clearInterval(beating)
  }
}

/** Takes out what was added by a start that didn't finish. */
async function clearSamples(): Promise<void> {
  const slugs = [cafe.slug, choir.slug]
  for (const { id } of await db.select().from(organization).where(inArray(organization.slug, slugs))) {
    await app.api.domains.removeAll({ orgId: id })
    for (const { id: formId } of await db.select({ id: form.id }).from(form).where(eq(form.orgId, id))) {
      await app.api.shortLinks.removeSubject({ subjectType: formType, subjectId: formId })
    }
    await db.batch([db.delete(form).where(eq(form.orgId, id)), db.delete(organization).where(eq(organization.id, id))])
  }
  const emails = [...demoPeople, another].map(({ email }) => email)
  await db.delete(user).where(inArray(user.email, emails))
}

/** Adds an organization with its people, and gives back who its owner is for the features. */
async function addOrganization(
  { name, slug }: { name: string; slug: string },
  people: readonly { userId: string; role: string }[]
): Promise<Actor & { orgId: string }> {
  const id = crypto.randomUUID()
  const createdAt = subDays(new Date(), 90)
  await db.batch([
    db.insert(organization).values({ id, name, slug, createdAt }),
    db.insert(member).values(
      people.map((person, at) => ({
        id: crypto.randomUUID(),
        organizationId: id,
        ...person,
        // The café comes first, so it's what people see when they sign in.
        createdAt: addDays(createdAt, slug === cafe.slug ? at : 30 + at)
      }))
    )
  ])
  await app.api.domains.add({ kind: "subdomain", label: slug, orgId: id })
  return { userId: people[0]!.userId, orgId: id, roles: ["owner"] }
}

const logoFile = (name: keyof typeof sampleLogos, fileName: string) => ({
  name: fileName,
  contentType: "image/svg+xml",
  body: new TextEncoder().encode(sampleLogos[name])
})

async function addCafe(people: ReadonlyMap<string, string>): Promise<void> {
  const owner = await addOrganization(
    cafe,
    [...demoPeople, another].map(({ email, role }) => ({ userId: people.get(email)!, role }))
  )
  const { orgId } = owner
  await saveBrand(orgId, {
    color: "#2C51D2",
    logoFileId: await addFile(owner, brandType, orgId, logoFile("cafe", "harbor-repair-cafe.svg")),
    logoColors: ["#2C51D2"],
    contactEmail: "hello@harbor-repair.example.com",
    privacyUrl: "https://harbor-repair.example.com/privacy"
  })
  await db.insert(invitation).values({
    id: crypto.randomUUID(),
    organizationId: orgId,
    email: "jules@example.com",
    role: "member",
    status: "pending",
    expiresAt: addDays(new Date(), 6),
    createdAt: subDays(new Date(), 1),
    inviterId: owner.userId
  })
  if (hasLocalDomains) {
    await addOwnDomain(orgId, "forms.harbor-repair.example.com")
  }

  const now = new Date()
  const forms = sampleForms(now)
  // The newest is first in the list, so the first of these is made last.
  await addForm(owner, forms.borrow, { daysAgo: 3 })
  await addForm(owner, forms.visit, {
    slug: "how-did-it-go",
    daysAgo: 40,
    answers: sample.visitAnswers,
    closed: { daysAgo: 23, words: "Thank you for telling us how it went. The next repair day is on its way." }
  })
  await addForm(owner, forms.news, { slug: "news", daysAgo: 60, answers: sample.newsAnswers })
  await addForm(owner, forms.volunteer, { slug: "volunteer", daysAgo: 30, answers: sample.volunteerAnswers })
  const brokenId = await addForm(owner, forms.broken, {
    slug: "whats-broken",
    daysAgo: 15,
    cover: "repair-cover",
    answers: sample.repairAnswers
  })
  await inListOrder(orgId)
  const [broken] = await db.select({ draft: form.draft }).from(form).where(eq(form.id, brokenId))
  await db
    .update(form)
    .set({ draft: withChanges(broken!.draft), updatedAt: now })
    .where(eq(form.id, brokenId))
  await addLinks(owner, brokenId, broken!.draft)
}

async function addChoir(people: ReadonlyMap<string, string>): Promise<void> {
  const owner = await addOrganization(choir, [
    { userId: people.get("alex@example.com")!, role: "owner" },
    { userId: people.get("theo@example.com")!, role: "member" }
  ])
  await saveBrand(owner.orgId, {
    color: "#C23B2A",
    logoFileId: await addFile(owner, brandType, owner.orgId, logoFile("choir", "dockside-choir.svg")),
    logoColors: ["#C23B2A", "#17324D", "#F6E7CD"],
    contactEmail: "sing@dockside.example.com"
  })
  await addForm(owner, choirForm(), {
    slug: "come-and-sing",
    daysAgo: 20,
    cover: "choir-cover",
    answers: sample.choirAnswers
  })
}

/** Puts the café's forms in the order its list shows them, whatever their first day was. */
async function inListOrder(orgId: string): Promise<void> {
  const slugs = ["borrow", "how-did-it-go", "news", "volunteer", "whats-broken"]
  const forms = await db.select({ id: form.id, slug: form.slug }).from(form).where(eq(form.orgId, orgId))
  for (const { id, slug } of forms) {
    const createdAt = subDays(new Date(), 60 - slugs.indexOf(slug ?? "borrow") * 5)
    await db.update(form).set({ createdAt }).where(eq(form.id, id))
  }
}

/** Real domains need real DNS records, which the samples don't have. */
async function addOwnDomain(orgId: string, hostname: string): Promise<void> {
  const { domains } = app.api
  const { domain: added } = await domains.add({ kind: "custom", hostname, orgId })
  // The first check proves whose it is, and the next finds it ready. A check soon after another is skipped unless the
  // last one is forgotten.
  await app.deliverEvents()
  await domains.check({ domainId: added.id, orgId })
  await db.update(btapDomainsDomain).set({ lastCheckedAt: null }).where(eq(btapDomainsDomain.id, added.id))
  await domains.check({ domainId: added.id, orgId })
  await domains.setPrimary({ domainId: added.id, primary: true, orgId })
}

interface SampleForm {
  /** Without one it's a draft. */
  slug?: string
  daysAgo: number
  cover?: Parameters<typeof samplePhoto>[0]
  answers?: readonly SampleAnswer[]
  closed?: { daysAgo: number; words: string }
}

async function addForm(
  owner: Actor & { orgId: string },
  content: FormContent,
  { slug, daysAgo, cover, answers = [], closed }: SampleForm
): Promise<string> {
  const [id, versionId, now] = [crypto.randomUUID(), crypto.randomUUID(), new Date()]
  const madeAt = subDays(now, daysAgo)
  const { orgId, userId } = owner
  const published = closed ? "closed" : "open"
  const status = slug ? published : "draft"
  await db.insert(form).values({
    id,
    orgId,
    createdBy: userId,
    slug: slug ?? null,
    status,
    draft: content,
    versionId: slug ? versionId : null,
    closedAt: closed ? subDays(now, closed.daysAgo) : null,
    closedWords: closed?.words ?? closedWords,
    lastNumber: answers.length,
    createdAt: madeAt,
    updatedAt: madeAt
  })
  const shown = cover
    ? { ...content, coverFileId: await addFile(owner, formType, id, await samplePhoto(cover)) }
    : content
  if (shown !== content) {
    await db.update(form).set({ draft: shown }).where(eq(form.id, id))
  }
  if (slug) {
    await db.batch([
      db.insert(formVersion).values({
        id: versionId,
        formId: id,
        number: 1,
        content: shown,
        publishedAt: madeAt,
        publishedBy: userId
      }),
      db.insert(formAddress).values({ orgId, slug, formId: id })
    ])
  }
  await addAnswers(owner, { formId: id, versionId, content: shown }, answers)
  return id
}

/** D1 takes 100 values in one statement. */
const inStatements = <Row extends object>(rows: readonly Row[]): Row[][] =>
  chunk([...rows], Math.floor(100 / Object.keys(rows[0] ?? { id: 1 }).length))

async function addAnswers(
  owner: Actor,
  { formId, versionId, content }: { formId: string; versionId: string; content: FormContent },
  answers: readonly SampleAnswer[]
): Promise<void> {
  if (answers.length === 0) {
    return
  }
  const now = new Date()
  const numbered = answers.map((answer, at) => ({ ...answer, id: crypto.randomUUID(), number: answers.length - at }))
  const responses = numbered.map(({ id, number, via = null, hoursAgo, change }) => ({
    id,
    formId,
    versionId,
    number,
    via,
    createdAt: subHours(now, hoursAgo),
    changedAt: change ? subHours(now, change.hoursAgo) : null
  }))
  const files = new Map<string, string>()
  for (const { id, photo } of numbered) {
    if (photo) {
      files.set(id, await addDraft(owner, responseType, await samplePhoto(photo)))
    }
  }
  const rows = numbered.flatMap(({ id, values, photo }) =>
    content.questions.flatMap((question) => {
      const given =
        question.kind === "file" ? [files.get(id)].filter((file) => file !== undefined) : values[question.id]
      const names = new Map(files.has(id) ? [[files.get(id)!, `${photo}.webp`]] : [])
      return (given ?? []).map((value, position) => ({
        responseId: id,
        formId,
        questionId: question.id,
        position,
        value,
        words: answerWords(question, value, names.get(value))
      }))
    })
  )
  for (const some of inStatements(responses)) {
    await db.insert(formResponse).values(some)
  }
  for (const some of chunk(inStatements(rows), 20)) {
    const [first, ...others] = some.map((each) => db.insert(formAnswer).values(each))
    await db.batch([first!, ...others])
  }
  for (const { id, change } of numbered) {
    if (change) {
      await db.insert(formAnswerChange).values({
        id: crypto.randomUUID(),
        responseId: id,
        questionId: change.questionId,
        before: change.before,
        changedAt: subHours(now, change.hoursAgo)
      })
    }
    const fileId = files.get(id)
    if (fileId) {
      await app.api.attachments.attach(
        { subjectType: responseType, subjectId: id, fileIds: [fileId] },
        { author: { type: "user", userId: owner.userId } }
      )
    }
  }
}

/** Adds the short links with two weeks of opens, more of them lately. */
async function addLinks(actor: Actor, formId: string, { name: title, description: under }: FormContent): Promise<void> {
  const twoWeeks = 14 * 24 * 60 * 60 * 1000
  for (const { code, clicks, name, beside } of sample.sampleLinks) {
    const metadata = beside ? { name, poster: { title, under, beside } } : { name }
    const { link } = await app.api.shortLinks.create(
      { code, target: { subjectType: formType, subjectId: formId }, owner: "org", metadata },
      { actor }
    )
    const now = Date.now()
    await app.api.shortLinks.recordClicks({
      linkId: link.id,
      clicks: Array.from({ length: clicks }, (_, at) => ({ at: new Date(now - twoWeeks * (at / clicks) ** 1.3) }))
    })
  }
}
