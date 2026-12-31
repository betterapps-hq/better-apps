import { recordTelemetry } from "@better-apps/testing/telemetry"
import { expect, it } from "vite-plus/test"
import { invoice, setup } from "../test/app.js"
import type { PresenceRooms } from "./adapter.js"

/** An app whose rooms are its own, so it has the route that pages open them at. */
function open(changes: Partial<PresenceRooms> = {}) {
  const { telemetry, spans } = recordTelemetry()
  const rooms: PresenceRooms = {
    join: async () => ({ ticket: "t1", room: "room 1" }),
    list: async () => [],
    disconnect: async () => undefined,
    open: async () => new Response("open"),
    ...changes
  }
  const t = setup({}, { adapter: { createRooms: () => rooms } }, {}, { telemetry })
  /** What was asked of the rooms since the last time. */
  const asked = () => spans.splice(0).filter(({ name }) => name.startsWith("presence.rooms."))
  return { t, spans, asked }
}

const attributes = { "better_apps.feature": "presence" }

it("records each request to a room once", async () => {
  const { t, asked } = open()
  await t.connect({ userId: "ada" })
  expect(asked()).toEqual([{ name: "presence.rooms.join", attributes, isFailed: false }])

  await t.app.api.presence.list(invoice)
  expect(asked()).toEqual([{ name: "presence.rooms.list", attributes, isFailed: false }])

  await t.app.api.presence.disconnect(invoice)
  expect(asked()).toEqual([{ name: "presence.rooms.disconnect", attributes, isFailed: false }])

  const address = "https://app.test/api/apps/presence/rooms/room%201"
  const response = await t.app.handler(new Request(address, { headers: { upgrade: "websocket" } }))
  expect(await response.text()).toBe("open")
  expect(asked()).toEqual([{ name: "presence.rooms.open", attributes, isFailed: false }])
})

it("says when a room failed, and never which room or who asked", async () => {
  const { t, spans, asked } = open({
    join: async () => {
      throw new TypeError("Ada Lovelace can't join inv-1")
    }
  })
  await expect(t.connect({ userId: "ada" })).rejects.toThrow("INTERNAL_ERROR")
  const everything = JSON.stringify(spans)
  for (const secret of ["Ada", "ada", "inv-1", "acme"]) {
    expect(everything).not.toContain(secret)
  }
  expect(asked()).toEqual([
    { name: "presence.rooms.join", attributes: { ...attributes, "error.type": "TypeError" }, isFailed: true }
  ])
})

it("has no route for rooms that are kept somewhere else", async () => {
  const { t } = open({ open: undefined })
  const address = "https://app.test/api/apps/presence/rooms/room%201"
  const response = await t.app.handler(new Request(address, { headers: { upgrade: "websocket" } }))
  expect(response.status).toBe(404)
})
