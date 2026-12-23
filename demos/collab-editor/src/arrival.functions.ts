// Who a page is for when its address doesn't say.
import { createServerFn } from "@tanstack/react-start"
import { getRequest, setResponseHeader } from "@tanstack/react-start/server"
import { guestCookie } from "better-apps"
import { z } from "zod"
import { app } from "./better-apps.server"
import { people, type Visitor } from "./demo"
import { subjectOf } from "./letters"

/** The first person who doesn't have the letter open, or a guest once they all do. */
export const chooseVisitor = createServerFn({ method: "GET" })
  .validator(z.object({ letterId: z.string() }))
  .handler(async ({ data }): Promise<Visitor> => {
    const here = await app.api.presence.list(subjectOf({ id: data.letterId }))
    return people.find(({ id }) => !here.some(({ userId }) => userId === id))?.id ?? "guest"
  })

/** Gives this browser an id of its own, so two guests aren't the same person. */
export const welcomeGuest = createServerFn({ method: "GET" }).handler(async () => {
  setResponseHeader("set-cookie", guestCookie(getRequest()))
})
