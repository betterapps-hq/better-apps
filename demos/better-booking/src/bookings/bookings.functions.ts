import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { hostMiddleware } from "../server/hostMiddleware"
import { records } from "../server/records.server"
import { guestLinks } from "../server/sendGuestEmail.server"

/** The link that opens a booking for its guest, for a host to send some other way than by email. */
export const getGuestLink = createServerFn({ method: "POST" })
  .middleware([hostMiddleware])
  .validator(z.object({ bookingId: z.string() }))
  .handler(async ({ data: { bookingId }, context: { host } }) => {
    const ref = { subjectType: schedulingSubjectTypes.booking, subjectId: bookingId }
    if (!(await records.canManage({ actor: host, ...ref }))) {
      throw new Error("Only its host, or someone who runs the organization, can send this link.")
    }
    return guestLinks.get(bookingId)
  })
