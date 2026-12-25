import { afterEach, expect, it, vi } from "vite-plus/test"
import { roomsAppAt } from "./rooms"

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
