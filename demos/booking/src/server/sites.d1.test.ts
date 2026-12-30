import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test"
import { createEmailTestHarness } from "void/email/testing"
import { createTestEnv, type TestEnv } from "void/testing"
import { fastBindings } from "../../test/fastBindings"

let local: TestEnv
beforeAll(async () => {
  local = await createTestEnv({
    vars: {
      VITE_BOOKING_URL: "http://booking.localhost",
      // Void sets it from `void.config.ts` when the app runs.
      __VOID_EMAIL_FROM: "bookings@betterbooking.example",
      ...fastBindings()
    }
  })
  await local.run(async () => (await import("../demo/demo.server")).demoReady())
})
afterAll(() => local.dispose())

/** The sample studio's id, and the owner of it. */
async function openStudio() {
  const { findOrganization } = await import("./organizations.server")
  const { app } = await import("./app.server")
  const { db, eq } = await import("void/db")
  const { user } = await import("@schema")
  const { id: orgId } = (await findOrganization("hollis-street"))!
  const [ada] = await db.select().from(user).where(eq(user.email, "ada@example.com"))
  return { app, orgId, asAda: { actor: { userId: ada!.id, orgId, roles: ["owner"] } } }
}

describe("where an organization’s booking pages are", () => {
  it("is found by its short name, or by a domain of its own that’s ready", async () => {
    await local.run(async () => {
      const { findOrganization } = await import("./organizations.server")
      const { orgId } = await openStudio()
      const studio = { id: orgId, name: "Hollis Street Music", slug: "hollis-street" }
      expect(await findOrganization("hollis-street")).toEqual(studio)
      expect(await findOrganization("book.hollisstreet.example.com.booking.localhost")).toEqual(studio)
      expect(await findOrganization("hollis-street.booking.localhost")).toEqual(studio)
      // Nobody's, still waiting for its records, and the app's own.
      expect(await findOrganization("nobody")).toBeNull()
      expect(await findOrganization("nobody.example.com")).toBeNull()
      expect(await findOrganization("lessons.hollisstreet.example.com.booking.localhost")).toBeNull()
      expect(await findOrganization("booking.localhost")).toBeNull()
    })
  })

  it("is its main domain, or under the app’s address without one", async () => {
    await local.run(async () => {
      const { findOrganization } = await import("./organizations.server")
      const { bookingSite } = await import("./records.server")
      const { orgId } = await openStudio()
      const globex = (await findOrganization("globex"))!
      expect(await bookingSite(orgId)).toBe("http://book.hollisstreet.example.com.booking.localhost")
      expect(await bookingSite(globex.id)).toBe("http://booking.localhost/book/globex")
    })
  })

  it("can sign guests in on its own domain, and nobody else’s can", async () => {
    await local.run(async () => {
      const { auth } = await import("./auth.server")
      // Better Auth checks where a sign-in comes from against these, but not in tests.
      const trusted = (host: string) =>
        auth.options.trustedOrigins(new Request(`http://${host}/api/auth/sign-in/anonymous`, { method: "POST" }))
      const own = "book.hollisstreet.example.com.booking.localhost"
      expect(await trusted(own)).toEqual([`http://${own}`])
      expect(await trusted("nobody.example.com")).toEqual([])
      // The app's own address always is.
      expect(await trusted("booking.localhost")).toEqual([])
      // Accounts are only on that one.
      const signIn = new Request(`http://${own}/api/auth/sign-in/email`, { method: "POST" })
      expect(await auth.options.trustedOrigins(signIn)).toEqual([])
    })
  })
})

describe("the emails guests get", () => {
  it("say what they booked, with one link that opens it on any device", async () => {
    await local.run(async () => {
      const inbox = createEmailTestHarness()
      const { app, orgId, asAda } = await openStudio()
      const { scheduling } = app.api
      const { series } = await scheduling.listSeries({ orgId, hasEventType: false }, asAda)
      const guitar = series.find(({ title }) => title === "Beginner guitar")!
      const { events } = await scheduling.listEvents({ seriesId: guitar.id, status: ["scheduled"], from: new Date() })
      const { id: eventId } = events.at(-1)!
      const { booking } = await scheduling.book(
        { eventId, name: "Kofi Mensah", email: "kofi@example.com" },
        { actor: { userId: "kofi", orgId: null, roles: [], anonymous: true } }
      )
      await app.deliverEvents()
      const sent = () => inbox.messages.filter(({ to }) => to[0]?.email === "kofi@example.com")
      const [first] = sent()
      expect(sent()).toHaveLength(1)
      expect(first!.from.email).toBe("bookings@betterbooking.example")
      expect(first!.text).toMatch(/^Hi Kofi,/)
      expect(first!.subject).toMatch(/: Beginner guitar$/)
      expect(first!.text).toMatch(/Hollis Street Music\s*$/)
      const linkIn = (text: string | undefined) => /See or change your booking: (\S+)/.exec(text ?? "")?.[1]
      const link = linkIn(first!.text)!

      // On another device, with nobody signed in, it opens the booking and lets them change it.
      const opened = await app.handler(new Request(link, { redirect: "manual" }))
      const page = new URL(opened.headers.get("location")!, link)
      expect(page.origin).toBe("http://book.hollisstreet.example.com.booking.localhost")
      expect(page.pathname).toBe(`/bookings/${booking.id}`)

      await scheduling.cancelBooking({ bookingId: booking.id }, asAda)
      await app.deliverEvents()
      expect(sent()).toHaveLength(2)
      expect(linkIn(sent()[1]!.text)).toBe(link)
      inbox.dispose()
    })
  })

  it("never have a link that doesn’t open the booking", async () => {
    await local.run(async () => {
      const { guestLinks } = await import("./sendGuestEmail.server")
      const { app, orgId, asAda } = await openStudio()
      const { shortLinks, scheduling } = app.api
      const { bookings } = await scheduling.listBookings({ orgId }, asAda)
      const target = { subjectType: "scheduling.booking", subjectId: bookings[1]!.booking.id } as const
      // One that only leads there, without letting anyone in.
      const { link: plain } = await shortLinks.create({ target })
      const sent = await guestLinks.get(target.subjectId)
      expect(sent).not.toBe(plain.shortUrl)
      expect(await guestLinks.get(target.subjectId)).toBe(sent)

      // Someone turns it off, such as after it was passed on.
      const { links } = await shortLinks.list(target)
      const { id: linkId } = links.find(({ shortUrl }) => shortUrl === sent)!
      await shortLinks.update({ linkId, enabled: false })
      const next = await guestLinks.get(target.subjectId)
      expect([sent, plain.shortUrl]).not.toContain(next)
      const opened = await app.handler(new Request(next!, { redirect: "manual" }))
      expect(new URL(opened.headers.get("location")!, next!).pathname).toBe(`/bookings/${target.subjectId}`)
    })
  })

  it("don’t stop a booking when one can’t be sent", async () => {
    await local.run(async () => {
      const inbox = createEmailTestHarness()
      const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined)
      const { sendGuestEmail } = await import("./sendGuestEmail.server")
      const { app, orgId, asAda } = await openStudio()
      const { bookings } = await app.api.scheduling.listBookings({ orgId }, asAda)
      const bookingId = bookings[0]!.booking.id
      await sendGuestEmail({ bookingId, orgId, to: { name: "Kofi", email: "kofi" }, subject: "Booked", lines: [] })
      expect(inbox.messages).toEqual([])
      expect(warned).toHaveBeenCalledWith("An email to a guest didn’t go out", expect.anything())
      warned.mockRestore()
      inbox.dispose()
    })
  })
})
