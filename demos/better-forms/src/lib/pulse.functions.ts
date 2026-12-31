import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { memberMiddleware } from "../server/memberMiddleware"
import { readPulse } from "../server/pulse.server"

export const getPulse = createServerFn({ method: "GET" })
  .middleware([memberMiddleware])
  .validator(z.object({ formId: z.string().max(100).optional() }))
  .handler(({ context: { member }, data }) => readPulse(member, data.formId))
