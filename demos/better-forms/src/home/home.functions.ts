import { createServerFn } from "@tanstack/react-start"
import { readTroubles } from "../server/copies.server"
import { listForms } from "../server/forms.server"
import { memberMiddleware } from "../server/memberMiddleware"
import { readPulse } from "../server/pulse.server"
import { latestAnswers } from "../server/responses.server"

/** The organization's forms, the latest answers to any of them, and the copies that didn't arrive. */
export const getHome = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .handler(async ({ context: { member } }) => {
    // First, so a change that comes while the rest is read isn't missed.
    const pulse = await readPulse(member)
    const [forms, latest, troubles] = await Promise.all([
      listForms(member.orgId),
      latestAnswers(member.orgId, 8),
      readTroubles(member)
    ])
    return { pulse, forms, latest, troubles }
  })
