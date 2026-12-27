// The app's server functions, run where they're called for whoever is looking. TanStack Start's build step would put a
// request between a page and its server here.
import type { ZodType } from "zod"
import { currentVisitor, track } from "./visitor"

type Handler = (args: { data: unknown }) => Promise<unknown>

/** Runs something while the server serves a request, and gives back what it returned. */
type Serve = (request: Request, run: () => Promise<unknown>) => Promise<unknown>

/** Makes `createServerFn`, for a server that serves requests this way. */
export const serverFunctions = (serve: Serve) => () => {
  let input: ZodType | undefined
  const builder = {
    validator(schema: ZodType) {
      input = schema
      return builder
    },
    handler: (run: Handler) => async (args?: { data: unknown }) => {
      const request = currentVisitor().request("/")
      try {
        return structuredClone(await track(serve(request, async () => run({ data: input?.parse(args?.data) }))))
      } catch (error) {
        // The page only gets what the network carries, which leaves an error with its message.
        throw structuredClone(error)
      }
    }
  }
  return builder
}
