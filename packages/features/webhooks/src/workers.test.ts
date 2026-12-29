// Runs in Cloudflare's own runtime, on this computer.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { bundleWorker, startWorker } from "../test/runtime.js"

const strictlyPublic = "global_fetch_strictly_public"
let code = ""
let worker: Awaited<ReturnType<typeof startWorker>>

const answers: Record<string, (request: IncomingMessage, response: ServerResponse) => void> = {
  "/ok": (request, response) => {
    let body = ""
    request.on("data", (part) => (body += String(part)))
    request.on("end", () => {
      const { method, headers } = request
      response.writeHead(202, { "Retry-After": "60" }).end(JSON.stringify({ method, id: headers["webhook-id"], body }))
    })
  },
  "/redirect": (_, response) => void response.writeHead(307, { Location: "/ok" }).end(),
  "/endless": (_, response) => {
    response.writeHead(500)
    const timer = setInterval(() => response.write("x".repeat(600)), 5)
    response.on("close", () => clearInterval(timer))
  },
  "/slow": (_, response) => {
    response.writeHead(200)
    const timer = setInterval(() => response.write("."), 20)
    response.on("close", () => clearInterval(timer))
  },
  "/silent": () => undefined,
  "/gone": (request) => void request.socket.destroy()
}
const server = createServer((request, response) => answers[request.url ?? ""]?.(request, response))
const url = (path: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`

beforeAll(async () => {
  await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve))
  code = await bundleWorker()
  worker = await startWorker(code, [strictlyPublic])
}, 120_000)

afterAll(async () => {
  await worker?.stop()
  server.close()
  server.closeAllConnections()
})

describe("on Cloudflare Workers", () => {
  it("has nothing of Node in its bundle", () => {
    expect(code).not.toMatch(/(?:from|import|require\()\s*["']node:/)
  })

  it("starts, also in a Worker with Node's modules", async () => {
    expect(await worker.call("start")).toEqual({ result: "webhooks" })
    const withNode = await startWorker(code, [strictlyPublic, "nodejs_compat"])
    expect(await withNode.call("start")).toEqual({ result: "webhooks" })
    await withNode.stop()
  }, 120_000)

  it("doesn't start without the flag that keeps requests out of the app's own zone", async () => {
    for (const flags of [[], ["nodejs_compat"]]) {
      const without = await startWorker(code, flags)
      expect(await without.call("start")).toEqual({ error: expect.stringContaining(`["${strictlyPublic}"]`) })
      await without.stop()
    }
  }, 120_000)

  it("sends a request and reads the answer", async () => {
    const { result } = (await worker.call("send", { url: url("/ok") })) as { result: { body: string } }
    expect(result).toMatchObject({ statusCode: 202, retryAfter: 60 })
    expect(JSON.parse(result.body)).toEqual({ method: "POST", id: "1", body: '{"text":"é"}' })
  })

  it("doesn't follow a redirect", async () => {
    expect(await worker.call("send", { url: url("/redirect") })).toMatchObject({ result: { statusCode: 307 } })
  })

  it("only reads the first kilobyte of an answer that never ends", async () => {
    const answer = await worker.call("send", { url: url("/endless") })
    expect(answer).toEqual({ result: { statusCode: 500, body: "x".repeat(1024), retryAfter: null } })
    const longer = await worker.call("send", { url: url("/endless"), maxAnswerBytes: 5000 })
    expect(longer).toMatchObject({ result: { body: "x".repeat(5000) } })
  })

  it("gives up after the time a receiver has, wherever it stops", async () => {
    expect(await worker.call("send", { url: url("/silent"), timeoutMs: 300 })).toEqual({ error: "TIMEOUT" })
    expect(await worker.call("send", { url: url("/slow"), timeoutMs: 300 })).toEqual({ error: "TIMEOUT" })
  })

  it("says so when nobody answers", async () => {
    expect(await worker.call("send", { url: url("/gone") })).toEqual({ error: "UNREACHABLE" })
  })

  it("checks a webhook with its own Web Crypto", async () => {
    expect(await worker.call("verify")).toEqual({ result: "invoice.paid" })
  })

  it("reads what a sender signed", async () => {
    expect(await worker.call("receive")).toEqual({
      result: { id: "msg_1", type: "user.created", payload: { type: "user.created", data: "é" } }
    })
  })
})
