// What every request goes through before the app answers it.
import { page } from "@schema"
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { db } from "void/db"
import { startClock } from "../test/clock"
import { openSite, siteUrl } from "../test/site"
import { startInstance } from "./start"

type Step = (given: object) => Promise<unknown>

beforeEach(async () => {
  startClock()
  await openSite()
})

/** Takes a request through each step, and then answers it. A step can answer it before that. */
async function send(headers: Record<string, string>, handlerType: "serverFn" | "router") {
  const { requestMiddleware = [] } = (await startInstance.getOptions()) as { requestMiddleware?: readonly unknown[] }
  const steps = requestMiddleware.map((middleware) => (middleware as { options: { server: Step } }).options.server)
  const request = new Request(`${siteUrl}/_serverFn/deletePage`, { method: "POST", headers })
  const pagesThen: number[] = []
  const go = async (index: number): Promise<unknown> => {
    const step = steps[index]
    if (step) {
      return step({ request, handlerType, context: {}, pathname: "/", next: async () => go(index + 1) })
    }
    pagesThen.push(await db.$count(page))
    return { response: new Response("done") }
  }
  const answer = await go(0)
  const response = answer instanceof Response ? answer : (answer as { response: Response }).response
  return { status: response.status, pagesThen }
}

describe("a request", () => {
  it("is answered once the sample space is there, even the first one", async () => {
    expect(await send({ origin: siteUrl }, "serverFn")).toEqual({ status: 200, pagesThen: [6] })
  })

  it("from another site can't change anything", async () => {
    const elsewhere = { origin: "https://evil.example", "sec-fetch-site": "cross-site" }

    expect(await send(elsewhere, "serverFn")).toEqual({ status: 403, pagesThen: [] })
  })

  it("from another site still opens a page, such as with a link", async () => {
    expect((await send({ "sec-fetch-site": "cross-site" }, "router")).status).toBe(200)
  })
})
