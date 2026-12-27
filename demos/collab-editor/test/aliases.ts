// What the app finds in place of what only its own build or a Worker has.
import { fileURLToPath } from "node:url"
import type { Alias } from "vite-plus"

const fromHere = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const ofVoid = (path: string) => fileURLToPath(new URL(path, import.meta.resolve("void/db")))

export const aliases: Alias[] = [
  { find: "@schema", replacement: fromHere("../db/schema.ts") },
  // What a Worker has and Node doesn't, in memory.
  { find: "cloudflare:workers", replacement: fromHere("workers/index.ts") },
  { find: "void/db", replacement: fromHere("workers/db.ts") },
  // Void's part for the running app, without its build tools, as its plugin has it in `vite.config.ts`.
  { find: /^void$/, replacement: ofVoid("../handler/index.mjs") },
  { find: /^void\/env$/, replacement: ofVoid("../env/public.mjs") }
]
