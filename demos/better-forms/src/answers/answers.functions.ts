import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { readCharts } from "../server/charts.server"
import { managerMiddleware, memberMiddleware } from "../server/memberMiddleware"
import { readPulse } from "../server/pulse.server"
import { deleteAnswer, listAnswers, newestAnswer } from "../server/responses.server"
import { lastDays } from "../server/timeZone.server"
import { mostShown } from "./howMany"

const formId = z.string().max(100)
const responseId = z.string().max(100)

export const getAnswers = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(
    z.object({
      formId,
      search: z.string().max(100).optional(),
      show: z.number().int().min(1).max(mostShown),
      open: responseId.optional()
    })
  )
  .handler(async ({ context: { member }, data }) => {
    const pulse = await readPulse(member, data.formId)
    return { pulse, ...(await listAnswers(member, data)) }
  })

/** The answer the thank-you page is shown with while someone writes it. */
export const getNewestAnswer = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(({ context: { member }, data }) => newestAnswer(member, data.formId))

/** How many days the first chart shows. */
const chartDays = 15

export const getCharts = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId }))
  .handler(async ({ context: { member }, data }) => {
    const days = lastDays(chartDays)
    const pulse = await readPulse(member, data.formId)
    return { pulse, days, ...(await readCharts(member, data.formId, days[0]!)) }
  })

export const removeAnswer = createServerFn({ method: "POST" })
  .middleware([managerMiddleware])
  .validator(z.object({ formId, responseId }))
  .handler(({ context: { member }, data }) => deleteAnswer(member, data.formId, data.responseId))
