import { expect, it } from "vite-plus/test"
import { env } from "../../test/workers"
import { createNamespace } from "../../test/workers/durableObjects"
import { PageRoom } from "./pageRoom"
import { ownRooms } from "./rooms"

const rooms = ownRooms("/rooms")

it("lets a tab in with the ticket it was given, into the room of that page", async () => {
  env.PAGE_ROOM = createNamespace(PageRoom as never, {})
  const knock = async (pageId: string, ticket: string) => {
    const address = new URL(`${rooms.addressOf(pageId)}?ticket=${ticket}`, "https://pages.localhost")
    return (await rooms.connect(new Request(address, { headers: { upgrade: "websocket" } }), pageId)).status
  }

  const ticket = await rooms.admit("open-day-order", { canWrite: true })

  expect(await knock("open-day", ticket)).toBe(403)
  expect(await knock("open-day-order", ticket)).toBe(101)
})

it("reads a page's title and words", async () => {
  env.PAGE_ROOM = createNamespace(PageRoom as never, {})

  expect((await rooms.outline("open-day-order")).title).toBe("Running order")
})

it("has an address for any page", () => {
  expect(rooms.addressOf("open day")).toBe("/rooms/open%20day")
})

it("says what's missing when there are no rooms at all", async () => {
  delete env.PAGE_ROOM

  await expect(rooms.outline("open-day")).rejects.toThrow("Pages need a room. Set DEPLOY_TARGET=cloudflare.")
})
