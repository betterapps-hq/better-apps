import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { readCopiesOf, readCopyNotes } from "../server/copies.server"
import { managerMiddleware } from "../server/memberMiddleware"
import { readPulse } from "../server/pulse.server"
import { newestAnswer } from "../server/responses.server"

const formId = z.string().max(100)

/** A form's latest answer, and which apps have it. */
export const getLatestCopies = createServerFn({ method: "GET" })
  .middleware([managerMiddleware])
  .validator(z.object({ formId }))
  .handler(async ({ context: { member }, data }) => {
    const pulse = await readPulse(member, data.formId)
    const latest = await newestAnswer(member, data.formId)
    return { pulse, latest, copies: latest ? await readCopiesOf(member, data.formId, latest.id) : [] }
  })

/** Which apps have an answer. */
export const getCopiesOf = createServerFn({ method: "GET" })
  .middleware([managerMiddleware])
  .validator(z.object({ formId, responseId: z.string().max(100) }))
  .handler(({ context: { member }, data }) => readCopiesOf(member, data.formId, data.responseId))

/** The most answers and forms to ask about at once. */
export const mostNotes = 200

const ids = z.array(z.string().max(100)).max(mostNotes)

/** What the answers and forms are called that copies are about. It's a post, since the ids are too long for an address. */
export const getCopyNotes = createServerFn({ method: "POST" })
  .middleware([managerMiddleware])
  .validator(z.object({ responseIds: ids, formIds: ids }))
  .handler(({ context: { member }, data }) => readCopyNotes(member, data))
