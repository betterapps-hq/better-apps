import { createAttachmentsRepository } from "@better-apps/attachments/react"
import { createShortLinksRepository } from "@better-apps/short-links/react"
import type { App } from "./appTypes"

export const attachmentsRepository = /* @__PURE__ */ createAttachmentsRepository<App>()
export const shortLinksRepository = /* @__PURE__ */ createShortLinksRepository<App>()
