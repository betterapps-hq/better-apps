import type { AppAttachmentsTypes } from "@better-apps/attachments/client"
import type { app } from "./server/app.server"

/** The app's features, for typed clients and hooks. */
export type App = typeof app

export type AttachmentTypes = AppAttachmentsTypes<App>
