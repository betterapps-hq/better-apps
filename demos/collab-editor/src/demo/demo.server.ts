import { mentionToken } from "@better-apps/mentions"
import { demoSeed, member, organization, page, btapShortLinksLink, user } from "@schema"
import type { Actor } from "better-apps"
import { and, db, eq, inArray, isNull, lt } from "void/db"
import { env } from "void/env"
import { findWords } from "../comments/findWords"
import { app } from "../server/app.server"
import { auth } from "../server/auth.server"
import { appUrl } from "../server/url"
import { addMember } from "../spaces/members.server"
import { addSpace } from "../spaces/spaces.server"
import { pageSubject } from "../subjects"
import { firstDoc } from "../text/firstText"
import { outlineOf } from "../text/outline"
import { demoPassword, demoPeople } from "./demoPeople"
import { samplePages } from "./samplePages"
import { samplePdf } from "./samplePdf"
import { sampleChanges, sampleThreads, type SampleComment, type SamplePerson } from "./sampleTalk"

/** Whether the sample space and its accounts are on: in development, and where `PAGES_DEMO` says so. */
export const isDemo = import.meta.env.DEV || env.PAGES_DEMO

const minute = 60_000
const day = 24 * 60 * minute

/** The sample guest has no account, but their row needs an address, and starting over finds them by it. */
const guestEmail = "dorothy@guests.invalid"

let ready: Promise<void> | undefined

/** Adds the sample space to an empty database, once. Requests wait for it, so nobody sees half of it. */
export function demoReady(): Promise<void> {
  ready ??= prepare().catch((error: unknown) => {
    console.error("The sample space couldn’t be added", error)
    ready = undefined
    throw error
  })
  return ready
}

async function prepare(): Promise<void> {
  if (!isDemo) {
    return
  }
  while (!(await isAdded())) {
    if (await claim()) {
      await fill()
    } else {
      // Another server is adding it.
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}

async function isAdded(): Promise<boolean> {
  const [seed] = await db.select().from(demoSeed)
  return Boolean(seed?.finishedAt)
}

/** Whether it's this server's turn to add the sample space: nobody has started, or whoever did was cut off. */
async function claim(): Promise<boolean> {
  const now = Date.now()
  const claimed = await db
    .insert(demoSeed)
    .values({ id: "space", startedAt: new Date(now) })
    .onConflictDoUpdate({
      target: demoSeed.id,
      set: { startedAt: new Date(now) },
      setWhere: and(isNull(demoSeed.finishedAt), lt(demoSeed.startedAt, new Date(now - minute)))
    })
    .returning()
  return claimed.length > 0
}

async function fill(): Promise<void> {
  try {
    await clearSamples()
    await addSamples()
    await db.update(demoSeed).set({ finishedAt: new Date() }).where(eq(demoSeed.id, "space"))
  } catch (error) {
    await clearSamples()
    await db.delete(demoSeed)
    throw error
  }
}

/** Takes out what an unfinished start added, and nothing else. */
async function clearSamples(): Promise<void> {
  for (const { id } of samplePages) {
    while (!(await app.api.comments.removeSubject(pageSubject(id))).done) {
      // Each call removes some of them.
    }
  }
  const pages = await db.select({ orgId: page.orgId }).from(page).where(eq(page.id, samplePages[0].id))
  const orgIds = pages.map(({ orgId }) => orgId)
  await db.batch([
    db.delete(btapShortLinksLink).where(inArray(btapShortLinksLink.orgId, orgIds)),
    db.delete(organization).where(inArray(organization.id, orgIds)),
    db.delete(user).where(inArray(user.email, [...demoPeople.map(({ email }) => email), guestEmail]))
  ])
}

async function addSamples(): Promise<void> {
  const now = Date.now()
  const at = (ago: number) => new Date(now - ago * minute)

  const userIds: string[] = []
  for (const { name, email } of demoPeople) {
    const added = await auth.api.signUpEmail({ body: { name, email, password: demoPassword } })
    userIds.push(added.user.id)
  }
  const dorothy = crypto.randomUUID()
  await db.insert(user).values({
    id: dorothy,
    name: "Dorothy Vaughan",
    email: guestEmail,
    isAnonymous: true,
    createdAt: new Date(),
    updatedAt: new Date()
  })
  const [ada, grace, alan, katherine] = userIds as [string, string, string, string]
  const people: Readonly<Record<SamplePerson, string>> = { ada, grace, alan, katherine, dorothy }

  const orgId = await addSpace("Open day", ada)
  for (const id of [grace, alan, katherine, dorothy]) {
    await addMember(orgId, id, "writer")
  }
  // They joined one after another, days ago.
  for (const [index, id] of Object.values(people).entries()) {
    await db
      .update(member)
      .set({ createdAt: at((10 - index) * 24 * 60) })
      .where(and(eq(member.organizationId, orgId), eq(member.userId, id)))
  }
  await db
    .update(btapShortLinksLink)
    .set({ expiresAt: new Date(now + 24 * day) })
    .where(eq(btapShortLinksLink.subjectId, orgId))

  await db.insert(page).values(
    samplePages.map(({ id }) => {
      const { by, ago } = sampleChanges[id] ?? { by: "ada", ago: 0 }
      return {
        id,
        orgId,
        ...outlineOf(firstDoc(id)),
        createdAt: at(9 * 24 * 60),
        changedAt: at(ago),
        changedBy: people[by]
      }
    })
  )

  const actorOf = (person: SamplePerson): Actor => ({
    userId: people[person],
    orgId,
    roles: [person === "ada" ? "owner" : "writer"]
  })
  const by = ({ by: person, ago }: SampleComment) => ({ actor: actorOf(person), createdAt: at(ago) })
  const contentOf = ({ text }: SampleComment) => ({
    text: text.replace(/@([a-z]+)/g, (_, person: SamplePerson) => mentionToken(people[person]))
  })
  const docs = new Map(samplePages.map(({ id }) => [id, firstDoc(id)]))
  for (const { pageId, quote, comments, resolvedBy } of sampleThreads) {
    const doc = docs.get(pageId)
    const words = doc && findWords(doc, quote)
    if (!words) {
      throw new Error(`The sample page ${pageId} doesn't say “${quote}”.`)
    }
    const [first, ...replies] = comments
    const { thread, comment } = await app.api.comments.createThread(
      { ...pageSubject(pageId), anchor: { kind: "words", value: words }, comment: contentOf(first) },
      by(first)
    )
    await addExtras(comment.id, first, actorOf)
    for (const reply of replies) {
      const added = await app.api.comments.reply({ threadId: thread.id, ...contentOf(reply) }, by(reply))
      await addExtras(added.comment.id, reply, actorOf)
    }
    if (resolvedBy) {
      await app.api.comments.resolveThread({ threadId: thread.id }, { actor: actorOf(resolvedBy) })
    }
  }
  // Mentions are written when the comments' events are delivered.
  while ((await app.deliverEvents()).delivered > 0) {
    // Each call delivers some of them.
  }
}

/** Adds a comment's reactions, and uploads its file the way a browser would. */
async function addExtras(
  commentId: string,
  { by, reactions = [], file: sample }: SampleComment,
  actorOf: (person: SamplePerson) => Actor
): Promise<void> {
  const subject = { subjectType: "comments.comment", subjectId: commentId } as const
  for (const [person, emoji] of reactions) {
    await app.api.reactions.react({ ...subject, emoji }, { actor: actorOf(person) })
  }
  if (!sample) {
    return
  }
  const actor = actorOf(by)
  const body = samplePdf(sample.name, sample.size * 1024)
  const { file, upload } = await app.api.attachments.createUpload(
    { name: sample.name, contentType: "application/pdf", size: body.length, ...subject },
    { actor }
  )
  const response = await app.handler(
    new Request(new URL(upload.url, appUrl), { method: upload.method, headers: upload.headers, body })
  )
  if (!response.ok) {
    throw new Error(`The sample file ${sample.name} couldn't be uploaded: ${response.status}`)
  }
  await app.api.attachments.completeUpload({ fileId: file.id }, { actor })
}
