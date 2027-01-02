import { createHooks, type Repository } from "@better-apps/react"
import type { BetterApp } from "better-apps"
import { createMentionsRepository as defineRepository } from "./query"

export type MentionsRepository<App = BetterApp> = Repository<ReturnType<typeof defineRepository<App>>["endpoints"]>

/** Bind once at module scope with the server app's type to narrow the available inputs. */
export function createMentionsRepository<App = BetterApp>(): MentionsRepository<App> {
  return createHooks(defineRepository<App>())
}

export const mentionsRepository: MentionsRepository = /* @__PURE__ */ createMentionsRepository()
