import { formatISO, subDays } from "date-fns"
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { createTestEnv, type TestEnv } from "void/testing"
import { fastBindings } from "../../test/fastBindings"
import { handoutsType } from "../files/handoutsType"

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
      const { member, organization, user } = await import("@schema")
      await Promise.all([demoReady(), demoReady()])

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
      const { domain } = await import("@schema")
      await db.update(domain).set({ lastCheckedAt: null })
      const { domain: checked } = await app.api.domains.check({ domainId: ready.id, orgId })
      expect(checked.status).toBe("active")
    })
  })

  it("starts over when adding it failed, with nothing half done", async () => {
    await local.run(async () => {
      // The app logs why.
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
      const { auth } = await import("../server/auth.server")
      const { app } = await import("../server/app.server")
      const { demoReady } = await import("./demo.server")
      const { db } = await import("void/db")
      const { demoSeed, location, organization, room, user } = await import("@schema")
      // The studio and its classes are in by the time its links are made.
      const down = vi.spyOn(app.api.shortLinks, "create").mockRejectedValueOnce(new Error("The database is down."))
      await expect(demoReady()).rejects.toThrow("The database is down.")
      expect(logged).toHaveBeenCalledOnce()
      expect(await db.select().from(user)).toEqual([])
      expect(await db.select().from(organization)).toEqual([])
      expect(await db.select().from(demoSeed)).toEqual([])
      expect(await db.select().from(location)).toEqual([])
      expect(await db.select().from(room)).toEqual([])
      down.mockRestore()

      await demoReady()
      const { user: ada } = await auth.api.signInEmail({
        body: { email: "ada@example.com", password: "better-booking-demo" }
      })
      expect(ada.name).toBe("Ada Lovelace")
      expect((await db.select().from(organization)).map(({ slug }) => slug).toSorted()).toEqual([
        "globex",
        "hollis-street"
      ])
      logged.mockRestore()
    })
  })
})
