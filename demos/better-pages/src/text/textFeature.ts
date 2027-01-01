// The pages' text, as a feature of this app: it lets a tab into a page's room.
import type { PresenceRules } from "@better-apps/presence"
import { BetterAppsError, defineAction, defineFeature, defineRoute, type ActionContext, type Actor } from "better-apps"
import { z } from "zod"
// With its extension, because generating the schema loads this file in Node without a bundler.
import { pageSubject } from "../subjects.ts"
import type { PageRooms, PageDocuments } from "./rooms"
import { textsHttp } from "./textsHttp.ts"

/** Where the app takes the WebSockets of the pages' rooms. */
export const roomPath = "/api/apps/texts/rooms"

export interface TextOptions {
  rooms: PageRooms | PageDocuments | undefined
  /** Whether someone who can see a page can change it. Everyone else reads it. */
  canWrite(actor: Actor): boolean
  /** The rules of the room that shows who's here. Whoever can't join that one can't open the text either. */
  rules: Required<Pick<PresenceRules, "canJoinWhenShared">>
}

/** How a tab connects to a page's text. */
export type OpenedText = { canWrite: boolean } & ({ address: string; ticket: string } | { pageId: string })

const input = z.object({ pageId: z.string().min(1).max(64) })

type Caller = Pick<ActionContext<unknown>, "actor" | "request" | "subjects">

/** What a caller may do with a page's text, or `null` for nothing. */
async function accessOf({ canWrite, rules }: TextOptions, caller: Caller, pageId: string) {
  const { actor, request, subjects } = caller
  const ref = pageSubject(pageId)
  if (actor && (await subjects.canView(actor, ref))) {
    return { canWrite: canWrite(actor) }
  }
  const { shares, author } = await subjects.getVisitor(ref, { actor, request })
  const answers = await Promise.all(shares.map(async (share) => rules.canJoinWhenShared({ share, actor, ...ref })))
  return author !== null && answers.includes(true) ? { canWrite: false } : null
}

export function pageTexts(options: TextOptions) {
  const { rooms } = options
  return defineFeature({
    id: "texts",
    usesSubjects: ["page"],
    http: textsHttp,
    actions: {
      /** Checks what the caller may do with a page, and returns how to connect to its text. */
      open: defineAction({
        input,
        handler: async (context): Promise<OpenedText> => {
          const { pageId } = context.input
          const access = await accessOf(options, context, pageId)
          if (!access) {
            throw new BetterAppsError("NOT_FOUND", "That page doesn’t exist, or you can’t open it.")
          }
          if (!rooms) {
            throw new Error("Configure the page text store.")
          }
          if ("sync" in rooms) {
            return { pageId, ...access }
          }
          return { address: rooms.addressOf(pageId), ticket: await rooms.admit(pageId, access), ...access }
        }
      }),
      sync: defineAction({
        input: input.extend({
          vector: z.string().base64().max(65536),
          update: z.string().base64().max(2_000_000).optional()
        }),
        handler: async (context) => {
          const { pageId, vector, update } = context.input
          const access = await accessOf(options, context, pageId)
          if (!rooms || !("sync" in rooms) || !access || (update !== undefined && !access.canWrite)) {
            throw new BetterAppsError("NOT_FOUND", "That page doesn’t exist, or you can’t open it.")
          }
          return { ...(await rooms.sync(pageId, vector, update)), ...access }
        }
      })
    },
    routes: {
      room: defineRoute({
        path: `${roomPath}/:pageId`,
        method: "GET",
        handler: async ({ request, params }) =>
          rooms && "connect" in rooms
            ? rooms.connect(request, params.pageId ?? "")
            : new Response(null, { status: 404 })
      })
    }
  })
}
