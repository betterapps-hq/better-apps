import { createAttachmentsRepository } from "@better-apps/attachments/react"
import { createCommentsRepository } from "@better-apps/comments/react"
import { createReactionsRepository } from "@better-apps/reactions/react"
import { createShortLinksRepository } from "@better-apps/short-links/react"
import type { App } from "./app-types"

export const attachmentsRepository = /* @__PURE__ */ createAttachmentsRepository<App>()
export const commentsRepository = /* @__PURE__ */ createCommentsRepository<App>()
export const reactionsRepository = /* @__PURE__ */ createReactionsRepository<App>()
export const shortLinksRepository = /* @__PURE__ */ createShortLinksRepository<App>()
