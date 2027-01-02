import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { MentionsFeature } from "./feature"

/** Shared by headless callers and the React repository. */
export function createMentionsRepository<App = BetterApp>() {
  return createRepository<MentionsFeature, App>({ feature: "mentions" }).endpoints((build) => ({
    listMentions: build.infiniteQuery("listMentions")
  }))
}
