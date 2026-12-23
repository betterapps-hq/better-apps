// What only the app's server can do with a room: read it with everyone's user ids, and close its connections.
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { app } from "./better-apps.server"

const invoice = z.object({ invoiceId: z.string() })
const subjectOf = ({ invoiceId }: z.infer<typeof invoice>) =>
  ({ subjectType: "invoice", subjectId: invoiceId }) as const

/** The user ids of the signed-in people on an invoice. */
export const listPeople = createServerFn({ method: "GET" })
  .validator(invoice)
  .handler(async ({ data }) => {
    const people = await app.api.presence.list(subjectOf(data))
    return people.flatMap(({ userId }) => userId ?? [])
  })

/** Closes every connection to an invoice's room. Pages that still may join come back by themselves. */
export const closeRoom = createServerFn({ method: "POST" })
  .validator(invoice)
  .handler(async ({ data }) => {
    await app.api.presence.disconnect(subjectOf(data))
  })
