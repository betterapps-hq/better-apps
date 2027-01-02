import { afterEach, expect, it, vi } from "vite-plus/test"
import { readPeople } from "./documents.server"

vi.mock("./environment.server", () => ({ env: { BETTER_AUTH_SECRET: "s".repeat(40) } }))
vi.mock("../server/url", () => ({ appUrl: new URL("https://pages.test") }))
afterEach(() => vi.unstubAllGlobals())

const space = { organizationId: "day", subjectType: "space", subjectId: "open-day" }

function host(complete: boolean) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:8091\/rooms\//)
    const body = JSON.parse(String(init.body))
    if (init.method === "PUT") {
      return Response.json({ key: body.key, generation: "ab".repeat(16), epoch: 1 })
    }
    expect(body).toMatchObject({ actor: "service:pages", hidden: true, edit: false, observer: true })
    return Response.json({ ticket: "single" })
  })
  class Socket {
    onmessage?: (event: { data: string }) => void
    onclose?: () => void
    constructor(url: string, protocols: string[]) {
      expect(url).toMatch(/^ws:\/\/127\.0\.0\.1:8091\/rooms\//)
      expect(protocols).toContain("ticket.single")
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ type: "welcome" }) })
        for (const person of ["ada", "grace"]) {
          this.onmessage?.({
            data: JSON.stringify({
              type: "roster",
              complete: complete && person === "grace",
              members: [{ person, state: { metadata: { pageId: "plan" } } }]
            })
          })
        }
        this.close()
      })
    }
    close() {
      this.onclose?.()
    }
  }
  vi.stubGlobal("WebSocket", Socket)
}

it("reads every roster fragment through a hidden local session", async () => {
  host(true)
  expect((await readPeople(space)).map((member) => member.person)).toEqual(["ada", "grace"])
})
it("waits for the local owner during a release without retrying an authorization failure", async () => {
  host(true)
  const call = vi.fn<typeof fetch>(fetch)
  vi.stubGlobal("fetch", call)
  call.mockRejectedValueOnce(
    new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ECONNREFUSED" }) })
  )
  expect(await readPeople(space)).toHaveLength(2)
  expect(call).toHaveBeenCalledTimes(3)
  call.mockResolvedValueOnce(new Response(null, { status: 403 }))
  await expect(readPeople(space)).rejects.toThrow("403")
  expect(call).toHaveBeenCalledTimes(4)
})

it("refuses a partial roster when the room disconnects", async () => {
  host(false)
  await expect(readPeople(space)).rejects.toThrow("participants")
})
