import { defineEvent, defineFeature } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { add, receiver, setup, stopTheClock } from "../test/app.js"
import { codeOf } from "../test/errors.js"

stopTheClock()

const links = defineFeature({
  id: "links",
  events: {
    "link.clicked": defineEvent<{ orgId: string }>({ getOrgId: ({ orgId }) => orgId }),
    "link.created": defineEvent<{ orgId: string; createdAt: Date }>({
      getOrgId: ({ orgId }) => orgId,
      example: { orgId: "acme", createdAt: new Date("2027-01-01T00:00:00.000Z") }
    }),
    "link.checked": defineEvent<{ linkId: string }>()
  }
})

describe("the events a destination can choose", () => {
  it("are all that say whose they are, with the app's own last", async () => {
    const t = setup({}, { features: [links] })
    expect(await t.api.listEventTypes(undefined, t.as("alex"))).toEqual({
      eventTypes: [
        { feature: "links", type: "link.created", hasExample: true },
        { feature: "app", type: "invoice.paid", hasExample: true },
        { feature: "app", type: "invoice.sent", hasExample: false }
      ]
    })
    expect(await codeOf(t.api.create({ url: receiver, events: ["link.clicked"] }, t.as("alex")))).toBe("INVALID_INPUT")
  })

  it("are for the app to say", async () => {
    const t = setup(
      { isOffered: ({ feature, type }) => feature === "links" && type !== "link.created" },
      { features: [links] }
    )
    const { eventTypes } = await t.api.listEventTypes(undefined, t.as("alex"))
    expect(eventTypes).toEqual([{ feature: "links", type: "link.clicked", hasExample: false }])
    // Whoever chose all of them gets no others either.
    await add(t)
    await t.pay()
    expect(t.receivers.requests).toEqual([])
    expect(await t.eventRows()).toEqual([])
  })

  it("each have an example of what's sent", async () => {
    const t = setup({}, { features: [links] })
    const response = await t.fetch("GET", "/event-types/invoice.paid", { userId: "alex" })
    expect(await response.json()).toEqual({
      eventType: {
        feature: "app",
        type: "invoice.paid",
        example: { invoice: { id: "invoice_1", orgId: "acme", paidAt: "2027-01-04T07:00:00.000Z" } }
      }
    })
    const { eventType } = await t.api.getEventType({ type: "invoice.sent" }, t.as("alex"))
    expect(eventType).toEqual({ feature: "app", type: "invoice.sent", example: null })
    for (const type of ["invoice.lost", "link.clicked", "link.checked", "report.made", "webhook.test", "*"]) {
      expect(await codeOf(t.api.getEventType({ type }, t.as("alex")))).toBe("NOT_FOUND")
    }
  })

  it("look the way the app sends them", async () => {
    const seen: unknown[] = []
    const t = setup({
      transform: async ({ event }) => {
        seen.push(event.data)
        return { kind: event.type, sentAt: new Date("2027-01-02T00:00:00.000Z"), nothing: undefined }
      }
    })
    const { eventType } = await t.api.getEventType({ type: "invoice.paid" }, t.as("alex"))
    expect(eventType.example).toEqual({ kind: "invoice.paid", sentAt: "2027-01-02T00:00:00.000Z" })
    // It gets an example as it gets an event, with dates as text.
    expect(seen).toEqual([{ invoice: { id: "invoice_1", orgId: "acme", paidAt: "2027-01-04T07:00:00.000Z" } }])
  })
})
