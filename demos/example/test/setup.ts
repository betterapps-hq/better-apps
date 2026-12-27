// Starts the app the way its server does, in the test's own process. The clock stands still, attachments go in a folder
// that's deleted afterwards, and server functions run where they're called, for whoever is looking.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createServerEntry } from "@tanstack/react-start/server"
import { afterAll, beforeEach, vi } from "vite-plus/test"
import type { ZodType } from "zod"
import { currentVisitor, track } from "./visitor"

/** The day the sample invoices are written for, so their dates are the ones in `seed.ts`. */
const now = new Date("2026-11-06T12:00:00Z")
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

type Handler = (args: { data: unknown }) => Promise<unknown>

vi.mock("@tanstack/react-start", async (importActual) => ({
  ...(await importActual<object>()),
  createServerFn: () => {
    let input: ZodType | undefined
    const builder = {
      validator(schema: ZodType) {
        input = schema
        return builder
      },
      handler: (run: Handler) => async (args?: { data: unknown }) => {
        const request = currentVisitor().request("/")
        try {
          return structuredClone(
            await track(whileServing(request, async () => run({ data: input?.parse(args?.data) })))
          )
        } catch (error) {
          // The page only gets what the network carries, which leaves an error with its message.
          throw structuredClone(error)
        }
      }
    }
    return builder
  }
}))
