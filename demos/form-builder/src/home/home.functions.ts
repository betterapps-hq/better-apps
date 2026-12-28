import { createServerFn } from "@tanstack/react-start"
import { listForms } from "../server/forms.server"
import { memberMiddleware } from "../server/memberMiddleware"
import { readPulse } from "../server/pulse.server"
import { latestAnswers } from "../server/responses.server"

/** The organization's forms, and the latest answers to any of them. */
export const getHome = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .handler(async ({ context: { member } }) => {
    // First, so a change that comes while the rest is read isn't missed.
    const pulse = await readPulse(member)
    const [forms, latest] = await Promise.all([listForms(member.orgId), latestAnswers(member.orgId, 8)])
    return { pulse, forms, latest }
  })
