import { createShortLinksRepository } from "@better-apps/short-links/react"
import type { App } from "./appTypes"

export const shortLinksRepository = /* @__PURE__ */ createShortLinksRepository<App>()
