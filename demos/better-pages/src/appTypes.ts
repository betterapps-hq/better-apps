import type { AppAttachmentsTypes } from "@better-apps/attachments/client"
import type { AppCommentsTypes } from "@better-apps/comments/client"
import type { AppReactionsTypes } from "@better-apps/reactions/client"
import type { AppLinkSubjectType } from "@better-apps/short-links/client"
import type { z } from "zod"
import type { pageActivity, spaceActivity } from "./roomRules"
import type { app } from "./server/app.server"

/** The app's type. Browser code imports it as a type only, so no server code reaches the bundle. */
export type App = typeof app

export type CommentTypes = AppCommentsTypes<App>
export type ReactionTypes = AppReactionsTypes<App>
export type AttachmentTypes = AppAttachmentsTypes<App>
export type LinkSubjectType = AppLinkSubjectType<App>
/** Who has a page open. */
export type PageRoomTypes = { metadata: z.infer<typeof pageActivity> }
export type SpaceRoomTypes = { metadata: z.infer<typeof spaceActivity> }
