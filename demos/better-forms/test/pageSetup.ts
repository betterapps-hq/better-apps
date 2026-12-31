// What happy-dom leaves out of a page's window, and where its requests go.
import { afterAll, vi } from "vite-plus/test"
import { currentBrowser } from "./browser"
import { UploadRequest } from "./UploadRequest"

// Better Auth keeps the `fetch` it finds when it loads, so the app itself only loads after this.
vi.stubGlobal("fetch", async (address: string | URL | Request, init?: RequestInit) => {
  const { answer } = await import("./answer")
  return answer(address, init)
})

// A browser's timers end with its window. These are Node's, which would still run after happy-dom's window is gone, such
// as the one that Better Auth starts when a page closes.
const startTimer = globalThis.setTimeout
const timers = new Set<ReturnType<typeof setTimeout>>()
vi.stubGlobal("setTimeout", (...options: Parameters<typeof setTimeout>) => {
  const timer = startTimer(...options)
  timers.add(timer)
  return timer
})
afterAll(() => timers.forEach((timer) => clearTimeout(timer)))

// Files go up with this one.
vi.stubGlobal("XMLHttpRequest", UploadRequest)
// The router reads which host it's on from this, and happy-dom doesn't have it.
vi.stubGlobal("origin", window.location.origin)
// A test's window stays where it is, and says where it would have gone.
vi.spyOn(window.location, "assign").mockImplementation((address) => void currentBrowser().wentTo.push(String(address)))
