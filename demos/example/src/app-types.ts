import type { WorkflowsClient } from "@better-apps/approval-workflows/client"
import type { AppAttachmentsTypes } from "@better-apps/attachments/client"
import type { AppCommentsTypes, CommentsClient } from "@better-apps/comments/client"
import type { AppReactionsTypes } from "@better-apps/reactions/client"
import type { app } from "./better-apps.server"

/** The app's type. Browser code imports it as a type only, so no server code reaches the bundle. */
export type App = typeof app

/** The app's comment types: its subject types and anchor kinds. */
export type CommentTypes = AppCommentsTypes<App>

/** The comments store, typed for the app. */
export type Comments = CommentsClient<CommentTypes>

/** The approvals store, typed for the app's flows. */
export type Workflows = WorkflowsClient<App>

/** The app's reaction types: the subject types reactions are on, and the emoji it allows. */
export type ReactionTypes = AppReactionsTypes<App>

/** The app's attachment types: the subject types files go on. */
export type AttachmentTypes = AppAttachmentsTypes<App>
