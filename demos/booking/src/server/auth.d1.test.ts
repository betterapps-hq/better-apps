import type { WeeklyHours } from "@better-apps/scheduling"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { createTestEnv, type TestEnv } from "void/testing"

const site = "http://booking.localhost"
let local: TestEnv
beforeAll(async () => {
  local = await createTestEnv({ vars: { VITE_BOOKING_URL: site } })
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
  it("runs a studio from a new account, and keeps a guest’s booking when they make one", async () => {
    await local.run(async () => {
      const { auth } = await import("./auth.server")
      const { app } = await import("./app.server")
      const { scheduling } = app.api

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
      const from = new Date()
      const { slots } = await scheduling.getAvailability({
        eventTypeId: eventType.id,
        from,
        to: new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000)
      })
      const { booking } = await scheduling.book(
        { eventTypeId: eventType.id, startTime: slots[0]!.startTime, name: "Robin", email: "robin@example.com" },
        { request: new Request(site, { headers: guest.headers() }) }
      )
      expect(booking.status).toBe("confirmed")

      await guest.send("/api/auth/sign-up/email", {
        name: "Robin",
        email: "robin@example.com",
        password: "another long one"
      })
      const { bookings } = await scheduling.listBookings(
        { mine: true },
        { request: new Request(site, { headers: guest.headers() }) }
      )
      expect(bookings.map(({ booking: { id } }) => id)).toEqual([booking.id])
    })
  })
})
