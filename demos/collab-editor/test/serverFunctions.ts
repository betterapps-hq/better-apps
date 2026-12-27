// The app's server functions, without the build step that puts a request between a page and its server. They get what
// they're given and give what they return as copies, the way the network would.
import { AsyncLocalStorage } from "node:async_hooks"
import type { ZodType } from "zod"

/** Whoever calls server functions: a browser that knows who's signed in. */
export interface Caller {
  run<Result>(work: () => Promise<Result>): Promise<Result>
}

const calling = new AsyncLocalStorage<Caller>()

let page: Caller | null = null

/** Makes the calls of the page that's open come from this browser. */
export function callFrom(caller: Caller | null): void {
  page = caller
}

/** Makes the calls inside `work` come from this browser. */
export const callAs = <Result>(caller: Caller, work: () => Promise<Result>): Promise<Result> =>
  calling.run(caller, work)

type Handler = (given: { data: unknown }) => Promise<unknown>

export function createServerFn() {
  let input: ZodType | undefined
  const builder = {
    validator(schema: ZodType) {
      input = schema
      return builder
    },
    handler: (work: Handler) => async (given?: { data: unknown }) => {
      const caller = calling.getStore() ?? page
      if (!caller) {
        throw new Error("Nobody is calling. Open a page, or call it with someone's browser.")
      }
      const data = structuredClone(given?.data)
      return structuredClone(await caller.run(async () => work({ data: input ? input.parse(data) : data })))
    }
  }
  return builder
}
