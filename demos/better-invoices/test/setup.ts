// Starts the app the way its server does, in the test's own process. The clock stands still, attachments go in a folder
// that's deleted afterwards, and server functions run where they're called, for whoever is looking.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServerEntry } from "@tanstack/react-start/server"
import { afterAll, beforeEach, vi } from "vite-plus/test"
import { now } from "./now"
import { serverFunctions } from "./serverFunctions"

vi.useFakeTimers({ now, toFake: ["Date"] })
beforeEach(() => void vi.setSystemTime(now))

const files = mkdtempSync(join(tmpdir(), "better-invoices-"))
process.env.FILES_FOLDER = files
afterAll(() => rmSync(files, { recursive: true, force: true }))

/** Runs something while the server serves a request, and gives back what it returned. */
async function whileServing<T>(request: Request, run: () => Promise<T>): Promise<T> {
  let result: Promise<T> | undefined
  const server = createServerEntry({
    async fetch() {
      result = run()
      await result.catch(() => undefined)
      return new Response()
    }
  })
  await server.fetch(request)
  return result as Promise<T>
}

vi.mock("@tanstack/react-start", async (importActual) => ({
  ...(await importActual<object>()),
  createServerFn: serverFunctions(whileServing)
}))
