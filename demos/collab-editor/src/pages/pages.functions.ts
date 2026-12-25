import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { z } from "zod"
import { outcomeOf } from "../lib/outcome"
import { currentActor, currentWriter } from "../session/actor.server"
import { enterSpace } from "../spaces/spaces.server"
import { addPage, copyText, removePage, spacesOf } from "./pages.server"

const pageId = z.object({ pageId: z.string().min(1).max(64) })

export const createPage = createServerFn({ method: "POST" }).handler(async () =>
  outcomeOf(async () => addPage(await currentWriter()))
)

/** Brings a page's title and words up to date in the lists, after someone wrote in it. */
export const savePage = createServerFn({ method: "POST" })
  .validator(pageId)
  .handler(async ({ data }) => {
    const writer = await currentWriter()
    const [orgId] = await spacesOf([data.pageId])
    // Someone else can delete the page while its last changes are on their way here.
    if (orgId === writer.orgId) {
      await copyText(writer, data.pageId)
    }
  })

export const deletePage = createServerFn({ method: "POST" })
  .validator(pageId)
  .handler(async ({ data }) =>
    outcomeOf(async () => {
      await removePage((await currentWriter()).orgId, data.pageId)
      return null
    })
  )

/** Goes to the space a page is in, when it's another of the person's own, so a link to it opens from anywhere. */
export const enterPage = createServerFn({ method: "POST" })
  .validator(pageId)
  .handler(async ({ data }): Promise<boolean> => {
    const [actor, [orgId]] = await Promise.all([currentActor(), spacesOf([data.pageId])])
    if (!actor || !orgId) {
      return false
    }
    return actor.orgId === orgId || (await enterSpace(getRequest(), actor.userId, orgId))
  })
