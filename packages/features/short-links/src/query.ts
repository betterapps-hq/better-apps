import { createRepository } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { ShortLinksFeature } from "./feature"
import { createsLink, removesLink, updatesLink, refuse, linkAccess } from "./linkCache"
import type { AppLinkSubjectType } from "./linkList"
import type { LinkRules } from "./options"

export * from "./linkList"

type Links = ShortLinksFeature<{ subjects: Record<string, LinkRules> }>

export function createShortLinksRepository<App = BetterApp>() {
  type Subject = AppLinkSubjectType<App>
  return createRepository<Links, App>({ feature: "shortLinks", access: linkAccess }).endpoints((build) => ({
    listLinks: build.infiniteQuery("list", { onError: refuse }),
    link: build.query("get"),
    needsSignIn: build.query("needsSignIn"),
    clicksByDay: build.query("clicksByDay"),
    clickTotals: build.query("clickTotals"),
    clicksBy: build.query("clicksBy"),
    createLink: build.mutation("create", createsLink<Subject>()),
    updateLink: build.mutation("update", updatesLink),
    removeLink: build.mutation("remove", removesLink)
  }))
}
