import { defineHandler } from "void"
import { letterOf } from "../../../../demos/collab-editor/src/letters"
import { connectTo } from "../../../../demos/collab-editor/src/text/rooms"
import letterRoom from "../../durable-objects/letter-room"
import env from "../../env"
import { isFromApp } from "../../is-from-app"

/** Takes a page's WebSocket. */
export const GET = defineHandler((context) =>
  connectTo((letterId) => letterRoom.get(letterId), context.req.raw, context.req.param("letterId") ?? "")
)

/** Lets one page into a letter's room, for the main app's server. */
export const POST = defineHandler(async (context) => {
  const letter = letterOf(context.req.param("letterId") ?? "")
  if (!(await isFromApp(context.req.raw, env.PRESENCE_SECRET))) {
    return new Response(null, { status: 401 })
  }
  return letter ? new Response(await letterRoom.get(letter.id).admit()) : new Response(null, { status: 404 })
})
