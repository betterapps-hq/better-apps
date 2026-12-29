import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import { webhooks } from "./index.js"
import { findPlatform } from "./platform.js"
import { SendError } from "./sendError.js"
import { createCustomSend } from "./sendFromApp.js"
import { createWorkersSend } from "./sendFromWorkers.js"

const encryptionKey = "a key that's long enough to start with"
const request = { url: "https://example.com/", headers: {}, body: "{}", timeoutMs: 1000, maxAnswerBytes: 1024 }

afterEach(() => void vi.unstubAllGlobals())

describe("findPlatform", () => {
  it("knows Node", () => {
    expect(findPlatform()).toBe("node")
  })

  it.each([
    ["Bun", { versions: { node: "24.0.0", bun: "1.3.0" } }],
    ["Deno", { versions: { node: "24.0.0", deno: "2.0.0" } }],
    ["a browser", undefined]
  ])("needs the app's own way to send on %s", (_name, process) => {
    vi.stubGlobal("process", process)
    expect(findPlatform()).toBeNull()
    expect(() => webhooks({ encryptionKey })).toThrow("Pass a `send` that refuses private addresses.")
    expect(webhooks({ encryptionKey, send: async () => ({ statusCode: 200, body: "", retryAfter: null }) }).id).toBe(
      "webhooks"
    )
  })

  it("needs its flag on Workers, also when they have a `process`", () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" })
    expect(() => findPlatform()).toThrow("global_fetch_strictly_public")
    vi.stubGlobal("Cloudflare", { compatibilityFlags: { global_fetch_strictly_public: false } })
    expect(() => findPlatform()).toThrow("global_fetch_strictly_public")
    vi.stubGlobal("Cloudflare", { compatibilityFlags: { global_fetch_strictly_public: true } })
    expect(findPlatform()).toBe("workers")
  })
})

describe("the app's own way to send", () => {
  const codeOf = async (work: Promise<unknown>) => work.catch((error: unknown) => (error as SendError).code)

  it("gives back what it answers", async () => {
    const answer = { statusCode: 204, body: "", retryAfter: null }
    expect(await createCustomSend(async () => answer)(request)).toBe(answer)
  })

  it("says little about what goes wrong, since that can have the address in it", async () => {
    const failing = (error: unknown) => createCustomSend(async () => Promise.reject(error))(request)
    expect(await codeOf(failing(new Error("https://example.com/?token=1")))).toBe("UNREACHABLE")
    expect(await codeOf(failing(new DOMException("", "TimeoutError")))).toBe("TIMEOUT")
    expect(await codeOf(failing(new DOMException("", "AbortError")))).toBe("TIMEOUT")
    expect(await codeOf(failing("text"))).toBe("UNREACHABLE")
  })

  it("is given up on when it never settles", async () => {
    const send = createCustomSend(async () => new Promise(() => undefined))
    expect(await codeOf(send({ ...request, timeoutMs: 20 }))).toBe("TIMEOUT")
  })
})

describe("a Worker that has no requests left", () => {
  it("hasn't tried", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("Too many subrequests by single Worker invocation.")
    })
    await expect(createWorkersSend()(request)).rejects.toEqual(new SendError("NOT_SENT"))
  })
})
