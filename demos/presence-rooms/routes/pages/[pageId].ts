import { defineHandler } from "void"
import { connectTo } from "../../../collab-editor/src/text/rooms"
import pageRoom from "../../durable-objects/page-room"

/** Takes a tab's WebSocket. */
export const GET = defineHandler((context) =>
  connectTo(pageRoom.get(context.req.param("pageId") ?? ""), context.req.raw)
)
