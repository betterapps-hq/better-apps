import { schedulingSubjectTypes } from "@better-apps/scheduling"
import { delay } from "@buildkitgg/typescript-utils"
import {
  btapAttachmentsFile,
  demoSeed,
  btapDomainsDomain,
  btapLocationsLocation,
  member,
  organization,
  btapShortLinksLink,
  user
} from "@schema"
import type { Actor } from "better-apps"
import { subMilliseconds } from "date-fns"
import { waitUntil } from "void"
import { and, db, eq, inArray, isNull, lt, or } from "void/db"
import { env } from "void/env"
import type { AttachmentTypes } from "../appTypes"
import { handoutsType } from "../files/handoutsType"
import { locationType, roomType } from "../locations/photoTypes"
import { app, hasLocalDomains, restoreLocalDomains } from "../server/app.server"
import { auth } from "../server/auth.server"
import { optimizeDatabase } from "../server/optimizeDatabase.server"
import { demoPassword, demoPeople } from "./demoPeople"
import { samplePdf } from "./samplePdf"
import { samplePhoto, type PhotoName } from "./samplePhotos"
import { addSampleSchedule } from "./sampleSchedule.server"
import * as sample from "./sampleStudio"

/** Whether the sample studio and its accounts are on: in development, and where `BOOKING_DEMO` says so. */
export const isDemo = import.meta.env.DEV || env.BOOKING_DEMO

/** Another organization, with nothing in it yet. */
const other = { name: "Globex", slug: "globex" }

/** How often whatever adds the studio says that it still does, and how long after the last time it's gone. */
const [beat, silence] = [1000, 15_000]

let isReady = false

/**
 * Waits until the sample studio is in the database, so nobody sees half of it. Whoever comes first adds it.
 *
 * Each request looks in the database for itself, and none waits for another one's promise. Cloudflare can end what a
 * request does once its visitor leaves, and then that promise never settles.
 */
export async function demoReady(): Promise<void> {
  while (!isReady) {
    if (!isDemo || (await hasStudio())) {
      const organizations = await db.select({ id: organization.id }).from(organization)
      await restoreLocalDomains(organizations.map(({ id }) => id))
      isReady = true
    } else {
      await delay(250)
    }
  }
}

/** Whether the studio is there. Adds it, unless something else is doing that. */
async function hasStudio(): Promise<boolean> {
  const now = new Date()
  const goneBefore = subMilliseconds(now, silence)
  const [seed] = await db.select().from(demoSeed)
  if (seed?.finishedAt) {
    return true
  }
  const [claimed] = await db
    .insert(demoSeed)
    .values({ id: "studio", startedAt: now, aliveAt: now })
    .onConflictDoUpdate({
      target: demoSeed.id,
      set: { startedAt: now, aliveAt: now },
      setWhere: and(isNull(demoSeed.finishedAt), or(isNull(demoSeed.aliveAt), lt(demoSeed.aliveAt, goneBefore)))
    })
    .returning()
  if (!claimed) {
    return false
  }
  const adding = addStudio({ isHalfThere: seed !== undefined })
  // Goes on when this visitor leaves. What goes wrong is told to whoever waits below.
  waitUntil(adding.catch(() => undefined))
  await adding
  return true
}

async function addStudio({ isHalfThere }: { isHalfThere: boolean }): Promise<void> {
  const beating = setInterval(async () => {
    await db.update(demoSeed).set({ aliveAt: new Date() }).where(eq(demoSeed.id, "studio"))
  }, beat)
  try {
    if (isHalfThere) {
      await clearSamples()
    }
    await addSampleStudio()
    await optimizeDatabase()
    await db.update(demoSeed).set({ finishedAt: new Date() }).where(eq(demoSeed.id, "studio"))
  } catch (error) {
    console.error("The sample studio couldn’t be added", error)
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
  const slugs = [sample.studio.slug, other.slug]
  const emails = [...sample.hosts, ...demoPeople].map(({ email }) => email)
  for (const { id } of await db.select().from(organization).where(inArray(organization.slug, slugs))) {
    await app.api.domains.removeAll({ orgId: id })
    let isDone = false
    while (!isDone) {
      isDone = (await app.api.scheduling.removeOrganization({ orgId: id })).done
    }
    await db.batch([
      db.delete(btapShortLinksLink).where(eq(btapShortLinksLink.orgId, id)),
      db.delete(btapAttachmentsFile).where(eq(btapAttachmentsFile.orgId, id)),
      db.delete(btapLocationsLocation).where(eq(btapLocationsLocation.orgId, id)),
      db.delete(organization).where(eq(organization.id, id))
    ])
  }
  await db.delete(user).where(inArray(user.email, emails))
}

async function addPerson(name: string, email: string): Promise<string> {
  const { user } = await auth.api.signUpEmail({ body: { name, email, password: demoPassword } })
  return user.id
}

async function addOrganization(
  { name, slug }: { name: string; slug: string },
  people: readonly { userId: string; role: string }[]
): Promise<string> {
  const id = crypto.randomUUID()
  const createdAt = new Date()
  await db.batch([
    db.insert(organization).values({ id, name, slug, createdAt }),
    db
      .insert(member)
      .values(people.map((person) => ({ id: crypto.randomUUID(), organizationId: id, ...person, createdAt })))
  ])
  return id
}

async function addSampleStudio(): Promise<void> {
  const userIds = new Map<string, string>()
  for (const { id, name, email } of sample.hosts) {
    userIds.set(id, await addPerson(name, email))
  }
  const orgId = await addOrganization(
    sample.studio,
    sample.hosts.map(({ id, role }) => ({ userId: userIds.get(id)!, role }))
  )
  const alan = demoPeople[2]
  await addOrganization(other, [{ userId: await addPerson(alan.name, alan.email), role: "owner" }])

  const actorOf = (id: sample.HostName): Actor => ({
    userId: userIds.get(id)!,
    orgId,
    roles: [sample.hosts.find((host) => host.id === id)!.role]
  })
  const ids = await addSampleSchedule(app, orgId, actorOf)
  // Real domains need real DNS records, which the samples don't have.
  if (hasLocalDomains) {
    await addDomains(orgId)
  }
  await addLinks(ids, actorOf("ada"))

  const guitar = ids.get("beginner-guitar")!
  const grace = actorOf("grace")
  await addFile(actorOf("ada"), schedulingSubjectTypes.booking, ids.get("weekly")!, pdf("Scales in C and G", 120))
  await addFile(grace, handoutsType, guitar, pdf("Chord sheet, week 1", 84))
  await addFile(grace, handoutsType, guitar, pdf("Tuning your guitar", 210))
  const addPhoto = async (type: typeof locationType | typeof roomType, name: PhotoName) =>
    addFile(grace, type, ids.get(name)!, await samplePhoto(name))
  for (const { id, rooms } of sample.locations) {
    await addPhoto(locationType, id)
    for (const each of rooms) {
      await addPhoto(roomType, each.id)
    }
  }
}

const pdf = (name: string, kilobytes: number) => ({
  name: `${name}.pdf`,
  contentType: "application/pdf",
  body: samplePdf(name, kilobytes * 1024)
})

async function addDomains(orgId: string): Promise<void> {
  const { domains } = app.api
  for (const { hostname, label, isPrimary } of sample.domains) {
    const { domain: added } = await domains.add(
      label ? { kind: "subdomain", label, orgId } : { kind: "custom", hostname: hostname!, orgId }
    )
    if (added.kind === "custom") {
      // The first check proves whose it is, and the next finds it ready. A check soon after another is skipped unless
      // the last one is forgotten.
      await app.deliverEvents()
      await domains.check({ domainId: added.id, orgId })
      await db.update(btapDomainsDomain).set({ lastCheckedAt: null }).where(eq(btapDomainsDomain.id, added.id))
      await domains.check({ domainId: added.id, orgId })
    }
    if (isPrimary) {
      await domains.setPrimary({ domainId: added.id, primary: true, orgId })
    }
  }
}

/** Adds the short links with a month of clicks, more of them lately. */
async function addLinks(ids: ReadonlyMap<string, string>, actor: Actor): Promise<void> {
  const month = 30 * 24 * 60 * 60 * 1000
  // The newest one is first in the list, so the first of these is made last.
  for (const { code, goesTo, sharedOn, clicks } of sample.links.toReversed()) {
    const isClass = sample.classes.some(({ id }) => id === goesTo)
    const { link } = await app.api.shortLinks.create(
      {
        code,
        target: {
          subjectType: isClass ? schedulingSubjectTypes.series : schedulingSubjectTypes.eventType,
          subjectId: ids.get(goesTo)!
        },
        owner: "org",
        metadata: { sharedOn }
      },
      { actor }
    )
    const now = Date.now()
    await app.api.shortLinks.recordClicks({
      linkId: link.id,
      clicks: Array.from({ length: clicks }, (_, index) => ({ at: new Date(now - month * (index / clicks) ** 1.5) }))
    })
  }
}

/** Uploads a file the way a browser would. */
async function addFile(
  actor: Actor,
  subjectType: AttachmentTypes["subjectType"],
  subjectId: string,
  { name, contentType, body }: { name: string; contentType: string; body: Uint8Array<ArrayBuffer> }
): Promise<void> {
  const { file, upload } = await app.api.attachments.createUpload(
    { name, contentType, size: body.length, subjectType, subjectId },
    { actor }
  )
  const url = new URL(upload.url, env.VITE_BOOKING_URL)
  const response = await app.handler(new Request(url, { method: upload.method, headers: upload.headers, body }))
  if (!response.ok) {
    throw new Error(`The sample file ${name} couldn't be uploaded: ${response.status}`)
  }
  await app.api.attachments.completeUpload({ fileId: file.id }, { actor })
}
