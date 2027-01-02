import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { BetterAppsClient } from "better-apps/client"
import { createReactionsClient, type AppReactionsTypes, type Subject } from "./client"
import type { ReactionTarget, ReactorTarget, UserReactionTarget } from "./options"
import { reactionReads } from "./queries"

function reactionWorkflow<App>(client: BetterAppsClient<App>) {
  type Types = AppReactionsTypes<App>
  const { react, unreact, removeReactions } = createReactionsClient<App>(client)
  return {
    react,
    unreact,
    removeReactions: (input: Subject<Types["subjectType"]>) => removeReactions(input),
    removeEmojiReactions: (input: ReactionTarget<Types>) => removeReactions(input),
    removeUserReactions: (input: ReactorTarget<Types["subjectType"]>) => removeReactions(input),
    removeReaction: (input: UserReactionTarget<Types>) => removeReactions(input)
  }
}

export function createReactionsRepository<App = BetterApp>() {
  return createRepository({ reads: reactionReads<App>(), workflow: reactionWorkflow<App> }).endpoints((build) => ({
    addReaction: build.mutation("react"),
    removeReaction: build.mutation("unreact"),
    clearReactions: build.mutation("removeReactions"),
    clearEmojiReactions: build.mutation("removeEmojiReactions"),
    clearUserReactions: build.mutation("removeUserReactions"),
    removeUserReaction: build.mutation("removeReaction")
  }))
}
