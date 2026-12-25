import { defineHandler } from "void"
import { questions } from "../../../../collab-editor/src/text/rooms"
import pageRoom from "../../../durable-objects/page-room"
import env from "../../../env"
import { isFromApp } from "../../../is-from-app"

const isQuestion = (name: string | undefined): name is keyof typeof questions =>
  name !== undefined && Object.hasOwn(questions, name)

/** Does what the main app's server asks of a page's room, such as letting a tab in. */
export const POST = defineHandler(async (context) => {
  if (!(await isFromApp(context.req.raw, env.PRESENCE_SECRET))) {
    return new Response(null, { status: 401 })
  }
  const question = context.req.param("question")
  if (!isQuestion(question)) {
    return new Response(null, { status: 404 })
  }
  const answer = await questions[question](pageRoom.get(context.req.param("pageId") ?? ""), await context.req.json())
  return Response.json(answer ?? null)
})
