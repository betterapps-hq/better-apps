import { createRepository, actions, mutation } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { createReactionsClient, type AppReactionsTypes, type Subject } from "./client"
import type { ReactionsFeature } from "./feature"
import type { ReactionTarget, ReactorTarget, UserReactionTarget } from "./options"
import { summaries } from "./summary"

const reactionActions = /* @__PURE__ */ actions<ReactionsFeature>("reactions")
const batch = /* @__PURE__ */ reactionActions.subjects("listReactions", "reactions", 50)

export function createReactionsRepository<App = BetterApp>() {
  type Types = AppReactionsTypes<App>
  const workflow = (client: object) => createReactionsClient<App>(client as BetterAppsClient<App>)
  const { list, read } = actions<ReactionsFeature, App>(
    "reactions",
    (name, { subjectType, subjectId }, { status, action }) => {
      if (name === "getSettings" || action === "getSettings") {
        return name
      }
      if (status === 401) {
        return "session"
      }
      return JSON.stringify([subjectType, subjectId])
    }
  )
  function clear<T extends Subject<Types["subjectType"]>>(action: string) {
    return mutation("reactions", action, {
      write: (client, input: T) => workflow(client).removeReactions(input),
      invalidates: []
    })
  }
  return createRepository({
    feature: "reactions",
    endpoints: {
      listReactions: summaries<Subject<Types["subjectType"]>>(batch),
      reactionSettings: read("getSettings"),
      listReactors: list("listReactors"),
      addReaction: mutation("reactions", "react", {
        write: (client, input: ReactionTarget<Types>) => workflow(client).react(input),
        invalidates: []
      }),
      removeReaction: mutation("reactions", "unreact", {
        write: (client, input: ReactionTarget<Types>) => workflow(client).unreact(input),
        invalidates: []
      }),
      clearReactions: clear<Subject<Types["subjectType"]>>("removeReactions"),
      clearEmojiReactions: clear<ReactionTarget<Types>>("removeEmojiReactions"),
      clearUserReactions: clear<ReactorTarget<Types["subjectType"]>>("removeUserReactions"),
      removeUserReaction: clear<UserReactionTarget<Types>>("removeReaction")
    }
  })
}
