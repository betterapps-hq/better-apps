import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { isEndingFree } from "../server/links.server"
import { memberMiddleware } from "../server/memberMiddleware"
import { readPulse } from "../server/pulse.server"
import { countSources, shortLinksOrigin } from "../server/sharing.server"

export const getSharing = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId: z.string().max(100) }))
  .handler(async ({ context: { member }, data: { formId } }) => {
    const pulse = await readPulse(member, formId)
    return { pulse, linksOrigin: shortLinksOrigin, ...(await countSources(member, formId)) }
  })

/** Whether nobody has the end of a short link yet, such as `library`. */
export const checkFreeEnding = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(z.object({ code: z.string().max(64) }))
  .handler(({ data }) => isEndingFree(data.code))
