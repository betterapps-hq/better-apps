import { demoSeed, domain, member, organization, schedulingStandIn, user } from "@schema"
import type { Actor } from "better-apps"
import { db, eq, inArray } from "void/db"
import { env } from "void/env"
import { localNow } from "../scheduling/clock.server"
import { subjectTypes } from "../scheduling/feature"
import { saveRecords, toStudio } from "../scheduling/store.server"
import { app, hasLocalDomains, restoreLocalDomains } from "../server/app.server"
import { auth } from "../server/auth.server"
import { demoPassword, demoPeople } from "./demoPeople"
import { samplePdf } from "./samplePdf"
import { sample, sampleRecords } from "./sampleRecords"

/** Whether the sample studio and its accounts are on: in development, and where `BOOKING_DEMO` says so. */
export const isDemo = import.meta.env.DEV || env.BOOKING_DEMO

let ready: Promise<void> | undefined

/** Adds the sample studio to an empty database, once. Requests wait for it, so nobody sees half of it. */
export function demoReady(): Promise<void> {
  ready ??= prepare().catch((error: unknown) => {
    console.error("The sample studio couldn’t be added", error)
    ready = undefined
    throw error
  })
  return ready
}

async function prepare(): Promise<void> {
  if (isDemo) {
    const [started] = await db
      .insert(demoSeed)
      .values({ id: "studio", startedAt: new Date() })
      .onConflictDoNothing()
      .returning()
    if (started) {
      try {
        await addSampleStudio()
        await db.update(demoSeed).set({ finishedAt: new Date() }).where(eq(demoSeed.id, "studio"))
      } catch (error) {
        await clearSamples()
        throw error
      }
    }
  }
  const organizations = await db.select({ id: organization.id }).from(organization)
  await restoreLocalDomains(organizations.map(({ id }) => id))
}

/** Takes out what a failed start added, so the next request starts over. */
async function clearSamples(): Promise<void> {
  const slugs = sample.organizations.map(({ id }) => id)
  const emails = [...sample.hosts, ...demoPeople].map(({ email }) => email)
  for (const { id } of await db.select().from(organization).where(inArray(organization.slug, slugs))) {
    await app.api.domains.removeAll({ orgId: id })
    await db.delete(schedulingStandIn).where(eq(schedulingStandIn.orgId, id))
  }
  await db.batch([
    db.delete(organization).where(inArray(organization.slug, slugs)),
    db.delete(user).where(inArray(user.email, emails)),
    db.delete(demoSeed)
  ])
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
  const [studio, other] = sample.organizations
  const userIds = new Map<string, string>()
  for (const { id, name, email } of sample.hosts) {
    userIds.set(id, await addPerson(name, email))
  }
  const orgId = await addOrganization(
    { name: studio!.name, slug: studio!.id },
    sample.hosts.map(({ id, role }) => ({ userId: userIds.get(id)!, role }))
  )
  const alan = demoPeople[2]
  await addOrganization({ name: other!.name, slug: other!.id }, [
    { userId: await addPerson(alan.name, alan.email), role: "owner" }
  ])

  const records = sampleRecords({ orgId, userIds, today: localNow().slice(0, 10) })
  await saveRecords(orgId, records)
  // Real domains need real DNS records, which the samples don't have.
  if (hasLocalDomains) {
    await addDomains(orgId)
  }

  const actorOf = (id: string): Actor => ({
    userId: userIds.get(id)!,
    orgId,
    roles: [sample.hosts.find((host) => host.id === id)!.role]
  })
  await addLinks(orgId, actorOf("ada"))

  const { bookings } = toStudio(records)
  const weekly = bookings.find(({ dates, itemId }) => itemId === `${orgId}:piano-lesson` && dates.length > 1)!
  const guitar = `${orgId}:beginner-guitar`
  await addFile(actorOf("ada"), subjectTypes.booking, weekly.id, "Scales in C and G.pdf", 120)
  await addFile(actorOf("grace"), subjectTypes.class, guitar, "Chord sheet, week 1.pdf", 84)
  await addFile(actorOf("grace"), subjectTypes.class, guitar, "Tuning your guitar.pdf", 210)
}

async function addDomains(orgId: string): Promise<void> {
  const { domains } = app.api
  for (const entry of sample.organizations[0]!.domains!) {
    const added = await domains.add(
      entry.label
        ? { kind: "subdomain", label: entry.label, orgId }
        : { kind: "custom", hostname: entry.hostname, orgId }
    )
    if (added.kind === "custom") {
      // The first check proves whose it is, and the next finds it ready. A check soon after another is skipped unless
      // the last one is forgotten.
      await app.deliverEvents()
      await domains.check({ domainId: added.id, orgId })
      await db.update(domain).set({ lastCheckedAt: null }).where(eq(domain.id, added.id))
      await domains.check({ domainId: added.id, orgId })
    }
    if (entry.primary) {
      await domains.setPrimary({ domainId: added.id, orgId })
    }
  }
}

/** Adds the short links with a month of clicks, more of them lately. */
async function addLinks(orgId: string, actor: Actor): Promise<void> {
  const month = 30 * 24 * 60 * 60 * 1000
  // The newest one is first in the list, so the first of these is made last.
  for (const { code, goesTo, sharedOn, clicks } of sample.links.toReversed()) {
    const isClass = sample.classes.some(({ id }) => id === goesTo)
    const link = await app.api.shortLinks.create(
      {
        code,
        target: {
          subjectType: isClass ? subjectTypes.class : subjectTypes.eventType,
          subjectId: `${orgId}:${goesTo}`
        },
        owner: "org",
        metadata: { sharedOn }
      },
      { actor }
    )
    const now = Date.now()
    await app.api.shortLinks.recordClicks({
      id: link.id,
      clicks: Array.from({ length: clicks }, (_, index) => ({ at: new Date(now - month * (index / clicks) ** 1.5) }))
    })
  }
}

/** Uploads a small PDF the way a browser would. */
async function addFile(
  actor: Actor,
  subjectType: typeof subjectTypes.booking | typeof subjectTypes.class,
  subjectId: string,
  name: string,
  kilobytes: number
): Promise<void> {
  const body = samplePdf(name.replace(/\.pdf$/, ""), kilobytes * 1024)
  const { file, upload } = await app.api.attachments.createUpload(
    { name, contentType: "application/pdf", size: body.length, subjectType, subjectId },
    { actor }
  )
  const url = new URL(upload.url, env.VITE_BOOKING_URL)
  const response = await app.handler(new Request(url, { method: upload.method, headers: upload.headers, body }))
  if (!response.ok) {
    throw new Error(`The sample file ${name} couldn't be uploaded: ${response.status}`)
  }
  await app.api.attachments.completeUpload({ fileId: file.id }, { actor })
}
