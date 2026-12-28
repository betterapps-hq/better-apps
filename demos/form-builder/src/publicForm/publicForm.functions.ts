import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { z } from "zod"
import { Refused } from "../server/forms.server"
import { readLinkOwner, readPublicForm, readSite } from "../server/publicForm.server"
import { changeAnswer, readOwnAnswer, sendAnswer } from "../server/responses.server"

const site = z.string().max(300)
const slug = z.string().max(100)
const responseId = z.uuid()
const values = z.record(z.string().max(40), z.array(z.string().max(6000)).max(60))

export const getSite = createServerFn({ method: "GET" })
  .validator(z.object({ site }))
  .handler(({ data }) => readSite(data.site))

export const getLinkOwner = createServerFn({ method: "GET" })
  .validator(z.object({ code: z.string().max(100) }))
  .handler(({ data }) => readLinkOwner(data.code))

export const getPublicForm = createServerFn({ method: "GET" })
  .validator(z.object({ site, slug }))
  .handler(({ data }) => readPublicForm(data.site, data.slug))

export const sendResponse = createServerFn({ method: "POST" })
  .validator(
    z.object({
      formId: z.string().max(100),
      versionId: z.string().max(100),
      responseId,
      values,
      via: z.string().max(100).nullable(),
      /** A field that people don't see. Only a program that fills in everything fills it in. */
      trap: z.string().max(1000)
    })
  )
  .handler(({ data: { trap, ...answer } }) => {
    if (trap) {
      throw new Refused("Something filled in a hidden field. Reload the page, and send it again.")
    }
    return sendAnswer(answer, getRequest())
  })

/** Someone's own answer, for whoever opened its private link. */
export const getOwnAnswer = createServerFn({ method: "GET" })
  .validator(z.object({ responseId: z.string().max(100) }))
  .handler(({ data }) => readOwnAnswer(data.responseId, getRequest()))

export const changeResponse = createServerFn({ method: "POST" })
  .validator(z.object({ responseId, values }))
  .handler(({ data }) => changeAnswer(data.responseId, data.values, getRequest()))
