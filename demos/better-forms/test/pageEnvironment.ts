import { builtinEnvironments, type Environment } from "vite-plus/test/runtime"

const happyDom = builtinEnvironments["happy-dom"]

/** What the app's server gets from the page. happy-dom's own requests leave out cookies, as a browser's page has to. */
const kept = ["Request", "Response", "Headers", "Blob", "File", "FormData", "AbortController", "AbortSignal"] as const

/** A page to test in, with Node's own requests, since the whole server runs in the page. */
const page: Environment = {
  ...happyDom,
  name: "page",
  async setup(global: typeof globalThis, options) {
    const own = Object.fromEntries(kept.map((name) => [name, global[name]]))
    const made = await happyDom.setup(global, options)
    Object.assign(global, own)
    return made
  }
}

export default page
