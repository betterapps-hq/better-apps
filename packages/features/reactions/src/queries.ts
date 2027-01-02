import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { ReactionsFeature } from "./feature"
import { summaries } from "./summary"

export function reactionReads<App = BetterApp>() {
  return createRepository<ReactionsFeature, App>({
    feature: "reactions",
    access: (name, { subjectType, subjectId }, { status, action }) => {
      if (name === "getSettings" || action === "getSettings") {
        return name
      }
      if (status === 401) {
        return "session"
      }
      return JSON.stringify([subjectType, subjectId])
    }
  }).endpoints((build) => {
    return {
      listReactions: summaries(build.batchQuery("listReactions", { field: "reactions", limit: 50 })),
      reactionSettings: build.query("getSettings"),
      listReactors: build.infiniteQuery("listReactors")
    }
  })
}
