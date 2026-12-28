import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { hexColor } from "../forms/formContent"
import { saveBrand } from "../server/brand.server"
import { keepFiles } from "../server/files.server"
import { managerMiddleware } from "../server/memberMiddleware"
import { brandType } from "../server/recordTypes"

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
  .handler(async ({ context: { member }, data }) => {
    await saveBrand(member.orgId, data)
    await keepFiles(brandType, member.orgId, (id) => id === data.logoFileId)
  })
