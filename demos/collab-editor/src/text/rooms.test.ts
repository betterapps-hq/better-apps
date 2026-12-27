import { afterEach, expect, it, vi } from "vite-plus/test"
import { env } from "../../test/workers"
import { createNamespace } from "../../test/workers/durableObjects"
import { PageRoom } from "./pageRoom"
import { ownRooms, questions, roomsAppAt, type PageRoomStub } from "./rooms"

const secret = "a".repeat(32)

afterEach(() => vi.unstubAllGlobals())

/** Answers for the rooms app, and keeps what it was asked. */
function answerWith(answer: () => Response) {
  const asked: Request[] = []
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    asked.push(new Request(input, init))
    return answer()
  })
  return asked
}

it("asks the rooms app for a tab's ticket with the secret both apps have", async () => {
  const asked = answerWith(() => Response.json("ticket"))
  const rooms = roomsAppAt("https://rooms.test/", secret)
  expect(await rooms.admit("open day", { canWrite: false })).toBe("ticket")
  expect(asked[0]).toMatchObject({ method: "POST", url: "https://rooms.test/pages/open%20day/admit" })
  expect(asked[0]?.headers.get("authorization")).toBe(`Bearer ${secret}`)
  expect(await asked[0]?.json()).toEqual({ canWrite: false })
  expect(rooms.addressOf("open day")).toBe("https://rooms.test/pages/open%20day")
})

it("doesn't let a tab in when the rooms app doesn't", async () => {
  answerWith(() => new Response(null, { status: 401 }))
  await expect(roomsAppAt("https://rooms.test", secret).admit("open-day", { canWrite: true })).rejects.toThrow("401")
})

it("does the same with rooms in an app of their own as with its own", async () => {
  const pageRooms = createNamespace(PageRoom as never, {})
  const roomOf = (pageId: string) => pageRooms.getByName(pageId) as unknown as PageRoomStub
  // The rooms app, which does what it's asked at each address.
  vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
    const [pageId = "", question = ""] = new URL(address).pathname.split("/").slice(2)
    const given = JSON.parse(String(init.body)) as object
    return Response.json((await questions[question as keyof typeof questions](roomOf(pageId), given)) ?? null)
  })
  env.PAGE_ROOM = pageRooms

  for (const rooms of [roomsAppAt("https://rooms.test", secret), ownRooms("/rooms")]) {
    const knock = async (ticket: string) => {
      const address = `https://rooms.test/pages/open-day-order?ticket=${ticket}`
      return (await roomOf("open-day-order").fetch(new Request(address, { headers: { upgrade: "websocket" } }))).status
    }
    expect((await rooms.outline("open-day-order")).title).toBe("Running order")
    expect(await knock(await rooms.admit("open-day-order", { canWrite: true }))).toBe(101)
    expect(await knock("made-up")).toBe(403)
    expect(await rooms.recheck("open-day-order")).toBeUndefined()
    expect(await rooms.clear("open-day-order")).toBeUndefined()
  }
})

it("says what's missing when there are no rooms at all", async () => {
  delete env.PAGE_ROOM

  await expect(ownRooms("/rooms").outline("open-day")).rejects.toThrow(
    "Pages need a room. Set DEPLOY_TARGET=cloudflare, or PRESENCE_ROOMS_URL for the rooms app."
  )
})
