// Stands in for `cloudflare:workers`, which only exists in a Worker.
export { DurableObject } from "./durableObjects"

/** Where Void looks for what `cloudflare:workers` has. */
const key = Symbol.for("void.cloudflareModuleEnv.v1")
const shared = globalThis as { [key]?: Record<string, unknown> }

/** What the site is bound to: its database, its files, its rooms and its settings. */
export const env: Record<string, unknown> = (shared[key] ??= {})
