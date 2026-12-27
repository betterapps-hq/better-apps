// The app's server functions, without the build step that puts a request between a page and its server. They get what
// they're given and give what they return as copies, the way the network would.
import type { ZodType } from "zod"

/** Whoever calls server functions: a browser that knows who's signed in. */
export interface Caller {
  run<Result>(work: () => Promise<Result>): Promise<Result>
}

let page: Caller | null = null
let calling: Caller | null = null

/** Makes the calls of the page that's open come from this browser. */
export function callFrom(caller: Caller | null): void {
  page = caller
}

/** Makes the call that `work` starts with come from this browser. */
export function callAs<Result>(caller: Caller, work: () => Promise<Result>): Promise<Result> {
  calling = caller
  try {
    return work()
  } finally {
    calling = null
  }
}

type Handler = (given: { data: unknown }) => Promise<unknown>

export function createServerFn() {
  let input: ZodType | undefined
  const builder = {
    validator(schema: ZodType) {
      input = schema
      return builder
    },
    handler: (work: Handler) => async (given?: { data: unknown }) => {
      const caller = calling ?? page
      if (!caller) {
        throw new Error("Nobody is calling. Open a page, or call it with someone's browser.")
      }
      const data = structuredClone(given?.data)
      return structuredClone(await caller.run(async () => work({ data: input ? input.parse(data) : data })))
    }
  }
  return builder
}
