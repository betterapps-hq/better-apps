import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { expect, it, vi } from "vite-plus/test"
import { runJob, server } from "./runtime.js"

it("streams HTTP bodies, preserves separate cookies and drains work after the response", async () => {
  let finished = false
  let resolve!: () => void
  const promise = new Promise<void>((finish) => {
    resolve = finish
  })
  const { http, drain } = server(
    {
      async handler(req, ctx) {
        if (req.method === "HEAD") {
          return new Response(null, { status: 204 })
        }
        if (req.method === "GET") {
          throw new Error("private credentials")
        }
        expect(new URL(req.url).origin).toBe("https://app.example.org")
        expect(req.headers.get("range")).toBe("bytes=0-1")
        ctx?.waitUntil?.(
          promise.then(() => {
            finished = true
          })
        )
        return new Response(req.body, {
          status: 206,
          headers: [
            ["set-cookie", "a=1"],
            ["set-cookie", "b=2"]
          ]
        })
      }
    },
    "https://app.example.org"
  )
  http.listen(0, "127.0.0.1")
  await once(http, "listening")
  const url = "http://127.0.0.1:" + (http.address() as AddressInfo).port
  try {
    const health = await fetch(url + "/healthz")
    expect(health.status).toBe(200)
    expect(await health.text()).toBe("OK\n")
    expect((await fetch(url, { method: "HEAD" })).status).toBe(204)
    const failed = await fetch(url)
    expect(failed.status).toBe(500)
    expect(await failed.text()).toBe("")
    const response = await fetch(url + "/test", { method: "POST", body: "ok", headers: { range: "bytes=0-1" } })
    expect(response.status).toBe(206)
    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"])
    expect(await response.text()).toBe("ok")
    const closed = drain()
    expect(finished).toBe(false)
    resolve()
    await closed
    expect(finished).toBe(true)
  } finally {
    resolve()
    http.close()
  }
})
it("reports failed deliveries and bounds each attachment cleanup run", async () => {
  const deliverEvents = vi
    .fn<() => Promise<{ failed: number; delivered: number }>>()
    .mockResolvedValueOnce({ delivered: 0, failed: 1 })
    .mockResolvedValue({ delivered: 0, failed: 0 })
  const sweep = vi.fn<() => Promise<{ done: boolean }>>().mockResolvedValue({ done: false })
  const app = { deliverEvents, api: { attachments: { sweep } } }
  await expect(runJob(app, "events")).rejects.toThrow("events failed")
  await runJob(app, "events")
  expect(sweep).not.toHaveBeenCalled()
  await runJob(app, "sweep")
  expect(sweep).toHaveBeenCalledTimes(3)
  sweep.mockResolvedValue({ done: true })
  await runJob(app, "sweep")
  expect(sweep).toHaveBeenCalledTimes(4)
  await expect(runJob({ deliverEvents, api: {} }, "sweep")).rejects.toThrow("requires attachments")
})

it("keeps the replacement out of rotation until rooms are ready", async () => {
  let available = false
  const { http, drain } = server(
    { handler: async () => new Response("site") },
    "https://app.test",
    async () => available
  )
  http.listen(0, "127.0.0.1")
  await once(http, "listening")
  const url = "http://127.0.0.1:" + (http.address() as AddressInfo).port + "/healthz"
  try {
    expect((await fetch(url)).status).toBe(503)
    available = true
    expect((await fetch(url)).status).toBe(200)
    available = false
    expect((await fetch(url)).status).toBe(503)
  } finally {
    await drain()
  }
})
