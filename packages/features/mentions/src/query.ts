import { createRepository, actions } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { MentionsFeature } from "./feature"

/** Shared by headless callers and the React repository. */
export function createMentionsRepository<App = BetterApp>() {
  const { list } = actions<MentionsFeature, App>("mentions")
  return createRepository({ feature: "mentions", endpoints: { listMentions: list("listMentions") } })
}
