import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { hexColor } from "../forms/formContent"
import { saveLook } from "../server/brand.server"
import { managerMiddleware } from "../server/memberMiddleware"

/** Saves an organization's color and logo. Every form without its own color follows at once. */
export const changeBrand = createServerFn({ method: "POST" })
  .middleware([managerMiddleware])
  .validator(
    z.object({
      color: hexColor,
      logoFileId: z.string().max(100).nullable(),
      logoColors: z.array(hexColor).max(6)
    })
  )
  .handler(({ context: { member }, data }) => saveLook(member.orgId, data))
