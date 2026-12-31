// Server functions, run where they're called as whoever is looking.
import type { ZodType } from "zod"
import { currentVisit } from "../visit"

type Middleware = (args: { next: (added?: { context: object }) => Promise<void> }) => Promise<void>
type Handler = (args: { data: unknown; context: object }) => unknown

export const createMiddleware = () => ({ server: (middleware: Middleware) => middleware })

export function createServerFn({ method }: { method: string }) {
  let input: ZodType | undefined
  let middlewares: Middleware[] = []
  const builder = {
    validator(schema: ZodType) {
      input = schema
      return builder
    },
    middleware(added: Middleware[]) {
      middlewares = added
      return builder
    },
    handler: (run: Handler) => async (args?: { data: unknown }) => {
      // The site can be down for this too.
      const { answerFirst, studio } = currentVisit()
      const refused = await answerFirst?.(new Request(new URL("/_serverFn/", studio.url), { method }))
      if (refused) {
        throw new Error(await refused.text())
      }
      const context = {}
      for (const middleware of middlewares) {
        await middleware({ next: async (added) => void Object.assign(context, added?.context) })
      }
      const result = await run({ data: input?.parse(args?.data), context })
      // The page gets it as JSON, with dates and `undefined` the way the network leaves them.
      return result === undefined ? undefined : Response.json(result).json()
    }
  }
  return builder
}
