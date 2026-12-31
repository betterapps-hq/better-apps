// Server functions and their middleware, run where they're called, with the open browser's cookies.
import type { ZodType } from "zod"
import { currentBrowser } from "../browser"

interface Middleware {
  run?: (args: { next: (added?: { context: object }) => Promise<void>; context: never }) => Promise<void>
  before: Middleware[]
}

export function createMiddleware() {
  const made: Middleware = { before: [] }
  const builder = Object.assign(made, {
    middleware(before: Middleware[]) {
      made.before = before
      return builder
    },
    server(run: NonNullable<Middleware["run"]>) {
      made.run = run
      return builder
    }
  })
  return builder
}

async function runAll(middleware: readonly Middleware[], context: object): Promise<void> {
  for (const { before, run } of middleware) {
    await runAll(before, context)
    await run?.({ next: async (added) => void Object.assign(context, added?.context), context: context as never })
  }
}

type Handler = (args: { data: unknown; context: object }) => unknown

export function createServerFn({ method }: { method: string }) {
  let input: ZodType | undefined
  let before: Middleware[] = []
  const builder = {
    validator(schema: ZodType) {
      input = schema
      return builder
    },
    middleware(added: Middleware[]) {
      before = added
      return builder
    },
    handler: (run: Handler) => async (args?: { data: unknown }) => {
      const { answerFirst, origin } = currentBrowser()
      // The site can be down for this too.
      const refused = await answerFirst?.(new Request(new URL("/_serverFn/", origin), { method }))
      if (refused) {
        const { message } = (await refused.json()) as { message: string }
        throw new Error(message)
      }
      const context = {}
      await runAll(before, context)
      const data = await input?.parseAsync(structuredClone(args?.data))
      // The page gets a copy, as it would over the network.
      return structuredClone(await run({ data, context }))
    }
  }
  return builder
}

/** What a request brings to everything it runs. */
export const getGlobalStartContext = () => ({})
export const createCsrfMiddleware = () => createMiddleware()
export const createStart = <Options>(start: () => Options) => ({ getOptions: start })
