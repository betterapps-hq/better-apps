import type { AppAttachmentsTypes } from "@better-apps/attachments/client"
import type { AppLinkSubjectType } from "@better-apps/short-links/client"
import type { app } from "./server/app.server"

/** The app's features, for typed clients and hooks. */
export type App = typeof app

export type AttachmentTypes = AppAttachmentsTypes<App>

export type LinkSubjectType = AppLinkSubjectType<App>
