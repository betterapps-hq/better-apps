// The browser that page tests run in: happy-dom, with Node's own requests and responses. The app's server answers a
// page's requests in the same process, and it reads cookies, which a browser keeps from its pages.
import type { Window } from "happy-dom"
import { builtinEnvironments, type EnvironmentReturn } from "vite-plus/test/runtime"

const ofTheServer = ["Request", "Response", "Headers", "FormData", "AbortController", "AbortSignal"] as const

/** What the config sets for happy-dom, such as the address that pages are at. */
interface Options {
  happyDOM?: ConstructorParameters<typeof Window>[0]
}

export default {
  name: "browser",
  viteEnvironment: "client",
  async setup(global: typeof globalThis, options: Options): Promise<EnvironmentReturn> {
    const kept = ofTheServer.map((name) => [name, Object.getOwnPropertyDescriptor(global, name)!] as const)
    const browser = await builtinEnvironments["happy-dom"].setup(global, options)
    for (const [name, descriptor] of kept) {
      Object.defineProperty(global, name, descriptor)
    }
    return browser
  }
}
