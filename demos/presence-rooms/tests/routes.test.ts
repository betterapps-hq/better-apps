// What each route decides before a room hears of a request. These run here and not in Cloudflare's runtime, so coverage
// can see them. The rooms are still the ones of the running app.
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { createTestApp, createTestEnv, type TestApp, type TestEnv } from "void/testing"
import { env } from "./workers"

const secret = "a".repeat(32)

let app: TestApp
let local: TestEnv
beforeAll(async () => {
  app = await createTestApp({ vars: { PRESENCE_SECRET: secret } })
  const { PAGE_ROOM, PRESENCE_ROOM } = app.env as Record<string, unknown>
  Object.assign(env, { PRESENCE_ROOM })
  local = await createTestEnv({ vars: { PRESENCE_SECRET: secret, PAGE_ROOM } })
  const { default: pageRoom } = await import("../durable-objects/page-room")
  // The app's build does this for each class in `durable-objects`.
  pageRoom.__bind("PAGE_ROOM", "page-room")
})
afterAll(async () => {
  await local.dispose()
  await app.dispose()
})

type Route = (context: unknown) => Promise<Response>

/** What a route answers, with what's in its address. */
const answer = (route: unknown, path: string, params: Record<string, string>, init?: RequestInit) =>
  local.run(async () => {
    const raw = new Request(new URL(path, "http://rooms.test"), init)
    return (route as Route)({ req: { raw, param: (name: string) => params[name], json: async () => raw.json() } })
  })

describe("asking a page's room something", () => {
  const ask = async (question: string, given: string | null, body: object = {}) => {
    const { POST } = await import("../routes/pages/[pageId]/[question]")
    const params = { pageId: "open-day", question }
    return answer(POST, `/pages/open-day/${question}`, params, {
      method: "POST",
      headers: given === null ? {} : { authorization: given },
      body: JSON.stringify(body)
    })
  }

  it("answers the main app's server", async () => {
    const response = await ask("outline", `Bearer ${secret}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ words: "" })
  })

  it("says when it's done, for a question without an answer", async () => {
    const response = await ask("recheck", `Bearer ${secret}`)
    expect([response.status, await response.json()]).toEqual([200, null])
  })

  it.each([
    { who: "someone without the secret", given: null },
    { who: "someone with another one", given: `Bearer ${"b".repeat(32)}` },
    { who: "someone with the start of it", given: `Bearer ${secret.slice(1)}` },
    { who: "someone with more than it", given: `Bearer ${secret}a` }
  ])("refuses $who, also what no room answers", async ({ given }) => {
    expect((await ask("outline", given)).status).toBe(401)
    expect((await ask("publish", given)).status).toBe(401)
  })

  it.each(["publish", "constructor"])("doesn't know what no room answers, such as %s", async (question) => {
    expect((await ask(question, `Bearer ${secret}`)).status).toBe(404)
  })
})

it("takes no secret that's short enough to guess", async () => {
  const { isFromApp } = await import("../is-from-app")
  const showing = (given: string) => new Request(app.url, { headers: { authorization: `Bearer ${given}` } })
  const [short, enough] = ["a".repeat(31), "a".repeat(32)]
  expect(await isFromApp(showing(short), short)).toBe(false)
  expect(await isFromApp(showing(enough), enough)).toBe(true)
})

it("takes only a WebSocket at a page's address", async () => {
  const { GET } = await import("../routes/pages/[pageId]")
  expect((await answer(GET, "/pages/open-day", { pageId: "open-day" })).status).toBe(426)
})

describe("every other address", () => {
  it("is for the presence rooms, which answer the main app's server", async () => {
    const { POST } = await import("../routes/[...path]")
    const list = async (given: string) =>
      answer(
        POST,
        "/list",
        {},
        {
          method: "POST",
          headers: { authorization: `Bearer ${given}` },
          body: JSON.stringify({ room: { subjectType: "page", subjectId: "open-day" } })
        }
      )
    const listed = await list(secret)
    expect([listed.status, await listed.json()]).toEqual([200, []])
    expect((await list("b".repeat(32))).status).toBe(401)
  })

  it("has nothing to show in a browser", async () => {
    const { GET } = await import("../routes/[...path]")
    expect((await answer(GET, "/", {})).status).toBe(404)
  })
})
