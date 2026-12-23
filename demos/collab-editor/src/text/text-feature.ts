// The letters' text, as a feature of this app: it lets a page into a letter's room.
import type { PresenceRules } from "@better-apps/presence"
import { BetterAppsError, defineAction, defineFeature, defineRoute, type ActionContext } from "better-apps"
import { z } from "zod"
import { subjectOf } from "../letters"
import type { LetterRooms } from "./rooms"

/** Where this app takes the WebSockets of rooms that run in it. */
export const roomPath = "/api/apps/texts/rooms"

export interface TextOptions {
  rooms: LetterRooms
  /** The rules of the room that shows who's here. Whoever can't join that one can't open the text either. */
  rules: Required<Pick<PresenceRules, "canJoinWhenShared">>
}

/** How a page connects to a letter's text. */
export interface OpenedText {
  /** A path in this app, or the whole address of a room somewhere else. */
  address: string
  /** Works once, within a minute. */
  ticket: string
}

const input = z.object({ letterId: z.string().min(1).max(255) })

type Caller = Pick<ActionContext<unknown>, "actor" | "request" | "subjects">

async function mayOpen({ canJoinWhenShared }: TextOptions["rules"], caller: Caller, letterId: string) {
  const { actor, request, subjects } = caller
  const ref = subjectOf({ id: letterId })
  if (actor && (await subjects.canView(actor, ref))) {
    return true
  }
  const { shares, author } = await subjects.getVisitor(ref, { actor, request })
  const answers = await Promise.all(shares.map(async (share) => canJoinWhenShared({ share, actor, ...ref })))
  return author !== null && answers.includes(true)
}

export function letterTexts({ rooms, rules }: TextOptions) {
  return defineFeature({
    id: "texts",
    usesSubjects: ["letter"],
    actions: {
      /** Checks that the caller may read and change a letter, and returns how to connect to its text. */
      open: defineAction({
        input,
        handler: async (context): Promise<OpenedText> => {
          const { letterId } = context.input
          if (!(await mayOpen(rules, context, letterId))) {
            throw new BetterAppsError("NOT_FOUND", "That letter doesn’t exist, or you can’t open it.")
          }
          return { address: rooms.addressOf(letterId), ticket: await rooms.admit(letterId) }
        }
      })
    },
    routes: rooms.connect && {
      room: defineRoute({
        path: `${roomPath}/:letterId`,
        method: "GET",
        handler: async ({ request, params }) =>
          (await rooms.connect?.(request, params.letterId ?? "")) ?? new Response(null, { status: 404 })
      })
    }
  })
}
