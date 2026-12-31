import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { readInvitation } from "../server/invitations.server"

/** An invitation by the id in its link, or `null` once it's used, canceled or too old. */
export const getInvitation = createServerFn({ method: "GET" })
  .validator(z.object({ invitationId: z.string().max(100) }))
  .handler(({ data }) => readInvitation(data.invitationId))
