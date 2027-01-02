import { actions, createRepository, mutation } from "@better-apps/query"
import type { BetterApp } from "better-apps"
import type { AppLinkSubjectType } from "./client"
import type { ShortLinksFeature } from "./feature"
import { createLink, dropLink, replaceLink, refuse, linkAccess } from "./linkCache"
import type { LinkRules } from "./options"

type Links = ShortLinksFeature<{ subjects: Record<string, LinkRules> }>
const details = () => [
  ["shortLinks", "get"],
  ["shortLinks", "clicksByDay"],
  ["shortLinks", "clickTotals"],
  ["shortLinks", "clicksBy"]
]

export function createShortLinksRepository<App = BetterApp>() {
  type Subject = AppLinkSubjectType<App>
  const { read, list, write, remove } = actions<Links, App>("shortLinks", linkAccess)
  return createRepository({
    feature: "shortLinks",
    endpoints: {
      listLinks: list("list", refuse),
      link: read("get"),
      needsSignIn: read("needsSignIn"),
      clicksByDay: read("clicksByDay"),
      clickTotals: read("clickTotals"),
      clicksBy: read("clicksBy"),
      createLink: mutation("shortLinks", "create", { write: createLink<Subject>, invalidates: details }),
      updateLink: write("update", details, replaceLink),
      removeLink: remove("remove", details, dropLink)
    }
  })
}
