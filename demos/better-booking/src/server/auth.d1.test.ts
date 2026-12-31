import { schedulingSubjectTypes, type WeeklyHours } from "@better-apps/scheduling"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { createTestEnv, type TestEnv } from "void/testing"
import { fastBindings } from "../../test/fastBindings"

const site = "http://booking.localhost"
let local: TestEnv
beforeAll(async () => {
  // The local bucket only takes a body whose length it's told, which a request without a network doesn't say.
  local = await createTestEnv({ vars: { VITE_BOOKING_URL: site, STORAGE: fastBindings().STORAGE } })
})
afterAll(() => local.dispose())

/** A browser, which keeps its cookies between requests. */
function openBrowser(answer: (request: Request) => Promise<Response>) {
  const cookies = new Map<string, string>()
  return {
    headers: () => new Headers({ cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") }),
    async send(path: string, body?: object): Promise<unknown> {
      const headers = this.headers()
      headers.set("origin", site)
      headers.set("content-type", "application/json")
      const response = await answer(
        new Request(new URL(path, site), body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers })
      )
      for (const cookie of response.headers.getSetCookie()) {
        const [name = "", value = ""] = cookie.split(";")[0]!.split(/=(.*)/s)
        cookies.set(name, value)
      }
      expect(response.status).toBe(200)
      return response.json()
    }
  }
}

describe("accounts", () => {
  it("runs a studio from a new account, and keeps a guest’s booking and files when they make one", async () => {
    await local.run(async () => {
      const { auth } = await import("./auth.server")
      const { app } = await import("./app.server")
      const { attachments, scheduling } = app.api

      const host = openBrowser(auth.handler)
      await host.send("/api/auth/sign-up/email", { name: "Ada", email: "ada@example.com", password: "a long password" })
      await host.send("/api/auth/organization/create", { name: "Hollis Street", slug: "hollis" })
      const asHost = { request: new Request(site, { headers: host.headers() }) }
      const day: WeeklyHours["MO"] = [["09:00", "17:00"]]
      await scheduling.createSchedule(
        {
          name: "Working hours",
          timeZone: "Europe/London",
          hours: { MO: day, TU: day, WE: day, TH: day, FR: day, SA: day, SU: day },
          isDefault: true
        },
        asHost
      )
      const { eventType } = await scheduling.createEventType(
        { title: "Piano lesson", durationMinutes: 45, isPublic: true, metadata: {} },
        asHost
      )

      const guest = openBrowser(auth.handler)
      await guest.send("/api/auth/sign-in/anonymous", {})
      const asGuest = () => ({ request: new Request(site, { headers: guest.headers() }) })
      const from = new Date()
      const { slots } = await scheduling.getAvailability(
        { eventTypeId: eventType.id, from, to: new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000) },
        asGuest()
      )
      const { booking } = await scheduling.book(
        { eventTypeId: eventType.id, startTime: slots[0]!.startTime, name: "Robin", email: "robin@example.com" },
        asGuest()
      )
      expect(booking.status).toBe("confirmed")
      const record = { subjectType: schedulingSubjectTypes.booking, subjectId: booking.id } as const
      const body = new TextEncoder().encode("Moon River")
      const { file, upload } = await attachments.createUpload(
        { name: "Song.txt", contentType: "text/plain", size: body.length, ...record },
        asGuest()
      )
      await app.handler(
        new Request(new URL(upload.url, site), { method: upload.method, headers: upload.headers, body })
      )
      await attachments.completeUpload({ fileId: file.id }, asGuest())

      await guest.send("/api/auth/sign-up/email", {
        name: "Robin",
        email: "robin@example.com",
        password: "another long one"
      })
      const { bookings } = await scheduling.listBookings({ mine: true }, asGuest())
      expect(bookings.map(({ booking: { id } }) => id)).toEqual([booking.id])
      // It's still their file, so they can take it off again.
      await attachments.detach({ ...record, fileId: file.id }, asGuest())
      const { files } = await attachments.listFiles(
        { subjectType: record.subjectType, subjectIds: [record.subjectId] },
        asGuest()
      )
      expect(files[booking.id]).toEqual([])
    })
  })

  it("lets nobody start an organization as a guest, or delete one that people booked with", async () => {
    await local.run(async () => {
      const { auth } = await import("./auth.server")
      const send = async (browser: ReturnType<typeof openBrowser>, path: string, body: object) =>
        browser.send(path, body).then(
          () => "done",
          () => "refused"
        )
      const guest = openBrowser(auth.handler)
      await guest.send("/api/auth/sign-in/anonymous", {})
      expect(await send(guest, "/api/auth/organization/create", { name: "Mine", slug: "mine" })).toBe("refused")

      const owner = openBrowser(auth.handler)
      const person = { name: "June", email: "june@example.com", password: "a long password" }
      await owner.send("/api/auth/sign-up/email", person)
      const { id } = (await owner.send("/api/auth/organization/create", { name: "Cello", slug: "cello" })) as {
        id: string
      }
      expect(await send(owner, "/api/auth/organization/delete", { organizationId: id })).toBe("refused")
    })
  })

  it("starts someone who’s in more than one organization in the first they joined", async () => {
    await local.run(async () => {
      const { auth } = await import("./auth.server")
      const { identity } = await import("./app.server")
      const person = { email: "grace@example.com", password: "a long password" }
      const first = openBrowser(auth.handler)
      await first.send("/api/auth/sign-up/email", { name: "Grace", ...person })
      // In reverse order of their names, so that isn't what decides.
      const { id: firstId } = (await first.send("/api/auth/organization/create", {
        name: "Zither",
        slug: "zither"
      })) as {
        id: string
      }
      await first.send("/api/auth/organization/create", { name: "Accordion", slug: "accordion" })

      const next = openBrowser(auth.handler)
      await next.send("/api/auth/sign-in/email", person)
      const actor = await identity.getActor(new Request(site, { headers: next.headers() }))
      expect(actor?.orgId).toBe(firstId)
    })
  })
})
