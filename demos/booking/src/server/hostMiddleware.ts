import { redirect } from "@tanstack/react-router"
import { createMiddleware } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import type { Actor } from "better-apps"
import { identity } from "./app.server"

/** The person asking, who's in an organization. */
export type Host = Actor & { orgId: string }

/** Lets only an organization's people call a server function, and tells it who's asking. */
export const hostMiddleware = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const actor = await identity.getActor(getRequest())
  if (!actor || actor.anonymous || actor.orgId === null) {
    throw redirect({ to: "/sign-in" })
  }
  const host: Host = { ...actor, orgId: actor.orgId }
  return next({ context: { host } })
})
