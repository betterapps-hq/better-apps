import { formatISO, subDays, subMinutes } from "date-fns"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { createTestEnv, type TestEnv } from "void/testing"
import { fastBindings } from "../../test/fastBindings"
import { handoutsType } from "../files/handoutsType"
import { demoPassword } from "./demoPeople"

// Each test has a new database, and an app that has just started.
let local: TestEnv
beforeEach(async () => {
  vi.resetModules()
  local = await createTestEnv({ vars: { VITE_BOOKING_URL: "http://booking.localhost", ...fastBindings() } })
})
afterEach(() => local.dispose())

describe("the sample studio", () => {
  it("is all there after the first request, and only once", async () => {
    await local.run(async () => {
      const { demoReady } = await import("./demo.server")
      const { db } = await import("void/db")
      const { app } = await import("../server/app.server")
      const { demoSeed, member, organization, user } = await import("@schema")
      await Promise.all([demoReady(), demoReady()])
      // It said all along that it was still at it.
      const [seed] = await db.select().from(demoSeed)
      expect(seed!.aliveAt!.getTime()).toBeGreaterThan(seed!.startedAt.getTime())

      expect((await db.select({ email: user.email }).from(user)).map(({ email }) => email).toSorted()).toEqual([
        "ada@example.com",
        "alan@example.com",
        "grace@example.com",
        "omar@example.com"
      ])
      const organizations = await db.select().from(organization)
      expect(organizations.map(({ slug }) => slug).toSorted()).toEqual(["globex", "hollis-street"])
      const { id: orgId } = organizations.find(({ slug }) => slug === "hollis-street")!
      const ada = (await db.select().from(user)).find(({ email }) => email === "ada@example.com")!
      expect((await db.select().from(member)).find(({ userId }) => userId === ada.id)?.role).toBe("owner")
      const asAda = { actor: { userId: ada.id, orgId, roles: ["owner"] } }

      const { scheduling, shortLinks, domains, attachments } = app.api
      const { series } = await scheduling.listSeries({ orgId, hasEventType: false }, asAda)
      expect(series.map(({ title }) => title)).toContain("Beginner guitar")

      // One domain is ready, one waits for its records, and one is free.
      expect(
        (await domains.list({ orgId })).domains
          .map(({ hostname, status, primary }) => [hostname, status, primary])
          .toSorted()
      ).toEqual([
        ["book.hollisstreet.example.com", "active", true],
        ["hollis-street.booking.localhost", "active", false],
        ["lessons.hollisstreet.example.com", "pending", false]
      ])

      const { links } = await shortLinks.list({ owner: "org" }, asAda)
      expect(links.filter(({ metadata }) => metadata?.["sharedOn"]).map(({ code, clicks }) => [code, clicks])).toEqual([
        ["intro", 388],
        ["trial", 251],
        ["guitar", 214],
        ["drums", 167],
        ["theory", 96]
      ])

      // Their clicks are over the last month, more of them lately.
      const { id: linkId } = links.find(({ code }) => code === "intro")!
      const day = (daysAgo: number) => formatISO(subDays(new Date(), daysAgo), { representation: "date" })
      const clicksFrom = async (from: number, to: number) =>
        (await shortLinks.clicksByDay({ linkId, from: day(from), to: day(to) }, asAda)).total
      const [early, late] = [await clicksFrom(31, 24), await clicksFrom(7, 0)]
      expect(early).toBeGreaterThan(0)
      expect(late).toBeGreaterThan(early)

      const guitar = series.find(({ title }) => title === "Beginner guitar")!
      const { files } = await attachments.listFiles({ subjectType: handoutsType, subjectIds: [guitar.id] }, asAda)
      expect(files[guitar.id]?.map(({ name }) => name)).toEqual(["Chord sheet, week 1.pdf", "Tuning your guitar.pdf"])

      const { locations } = await app.api.locations.list({ orgId })
      expect(locations.map(({ name }) => name)).toEqual(["Hollis Street", "The Annex"])
      const places = locations.flatMap(({ photo, rooms }) => [photo, ...rooms.map((room) => room.photo)])
      expect(places).toHaveLength(8)
      for (const photo of places) {
        const shown = await app.handler(new Request(new URL(photo!.url, "http://booking.localhost")))
        expect(shown.headers.get("content-type")).toBe("image/webp")
      }
    })
  })

  it("stays as people left it when the app starts again, and its domains stay ready", async () => {
    await local.run(async () => {
      await (await import("./demo.server")).demoReady()
      const { db } = await import("void/db")
      const { organization } = await import("@schema")
      await db.update(organization).set({ name: "Hollis Street School" })
      vi.resetModules()

      await (await import("./demo.server")).demoReady()
      expect(await db.select({ name: organization.name }).from(organization)).toEqual([
        { name: "Hollis Street School" },
        { name: "Hollis Street School" }
      ])
      // Pretend domains are kept in memory, so without their records back this check would take one offline.
      const { app } = await import("../server/app.server")
      const { findOrganization } = await import("../server/organizations.server")
      const { id: orgId } = (await findOrganization("hollis-street"))!
      const ready = (await app.api.domains.list({ orgId })).domains.find(({ primary }) => primary)!
      const { btapDomainsDomain } = await import("@schema")
      await db.update(btapDomainsDomain).set({ lastCheckedAt: null })
      const { domain: checked } = await app.api.domains.check({ domainId: ready.id, orgId })
      expect(checked.status).toBe("active")
    })
  })

  it("starts over when adding it failed, with nothing half done", async () => {
    await local.run(async () => {
      // The app logs why.
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
      const { app } = await import("../server/app.server")
      const { demoReady } = await import("./demo.server")
      const { db } = await import("void/db")
      const schema = await import("@schema")
      // Everything else is in by the time its files go up.
      const down = vi.spyOn(app.api.attachments, "completeUpload").mockRejectedValueOnce(new Error("Storage is down."))
      await expect(demoReady()).rejects.toThrow("Storage is down.")
      expect(logged).toHaveBeenCalledOnce()
      const {
        btapAttachmentsFile,
        demoSeed,
        btapSchedulingEventType,
        btapLocationsLocation,
        organization,
        btapLocationsRoom,
        btapShortLinksLink,
        user
      } = schema
      for (const table of [
        btapAttachmentsFile,
        demoSeed,
        btapSchedulingEventType,
        btapLocationsLocation,
        organization,
        btapLocationsRoom,
        btapShortLinksLink,
        user
      ]) {
        expect(await db.select().from(table)).toEqual([])
      }
      down.mockRestore()
      logged.mockRestore()

      await demoReady()
      expect(await studioNow()).toEqual({ signedIn: "Ada Lovelace", organizations: ["globex", "hollis-street"] })
    })
  })

  it("starts over when whatever was adding it is gone", async () => {
    await local.run(async () => {
      const { db } = await import("void/db")
      const { demoSeed, organization, btapShortLinksLink } = await import("@schema")
      const { demoReady } = await import("./demo.server")
      const minuteAgo = subMinutes(new Date(), 1)
      await db.insert(demoSeed).values({ id: "studio", startedAt: minuteAgo, aliveAt: minuteAgo })
      await db
        .insert(organization)
        .values({ id: "half", name: "Hollis Street Music", slug: "hollis-street", createdAt: minuteAgo })
      const link = { id: "intro", code: "intro", owner: "org", orgId: "half", createdBy: "ada" }
      await db.insert(btapShortLinksLink).values({ ...link, createdAt: minuteAgo, updatedAt: minuteAgo })

      await demoReady()
      expect(await studioNow()).toEqual({ signedIn: "Ada Lovelace", organizations: ["globex", "hollis-street"] })
    })
  })

  it("is waited for when something else is adding it", async () => {
    await local.run(async () => {
      const { db } = await import("void/db")
      const { demoSeed, user } = await import("@schema")
      const { demoReady } = await import("./demo.server")
      const now = new Date()
      await db.insert(demoSeed).values({ id: "studio", startedAt: now, aliveAt: now })
      let isDone = false
      const waiting = demoReady().then(() => (isDone = true))
      await new Promise((resolve) => setTimeout(resolve, 600))
      expect(isDone).toBe(false)

      await db.update(demoSeed).set({ finishedAt: new Date() })
      await waiting
      // It didn't add anything itself.
      expect(await db.select().from(user)).toEqual([])
    })
  })
})

/** Who Ada's account signs in, and which organizations there are. */
async function studioNow() {
  const { auth } = await import("../server/auth.server")
  const { db } = await import("void/db")
  const { organization } = await import("@schema")
  const { user } = await auth.api.signInEmail({ body: { email: "ada@example.com", password: demoPassword } })
  const organizations = await db.select().from(organization)
  return { signedIn: user.name, organizations: organizations.map(({ slug }) => slug).toSorted() }
}
