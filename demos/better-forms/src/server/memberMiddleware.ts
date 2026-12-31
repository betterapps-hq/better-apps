import { redirect } from "@tanstack/react-router"
import { createMiddleware } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { hasAccount, readMember } from "./member.server"
import { isManager } from "./roles"

/** Lets only an organization's people call a server function, and tells it who's asking. */
export const memberMiddleware = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const request = getRequest()
  const member = await readMember(request)
  if (!member) {
    // Someone who was removed from their organization still has an account.
    throw redirect({ to: (await hasAccount(request)) ? "/sign-up" : "/sign-in" })
  }
  return next({ context: { member } })
})

/** Lets only the people who run an organization call a server function, such as one that deletes. */
export const managerMiddleware = createMiddleware({ type: "function" })
  .middleware([memberMiddleware])
  .server(async ({ next, context: { member } }) => {
    if (!isManager(member)) {
      throw new Error("Only an owner or an admin can do that.")
    }
    return next()
  })
