import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { identity } from "./identity.server"
import { organizationsOf, type OrganizationSummary } from "./organizations.server"
import { isOwner, roleNameOf } from "./roles"

/** Who the page is for. */
export interface Viewer {
  id: string
  name: string | null
  /** The organization they're in, or `null` before they have one. */
  organization: OrganizationSummary | null
  /** Every organization they can switch to, that one included. */
  organizations: OrganizationSummary[]
  /** Whether they own the organization they're in, so they can delete any comment or file in it. */
  isOwner: boolean
  /** What they are in the organization they're in, such as "Accountant". */
  role: string
}

/** Reads who the request is for from the app's identity, or `null` when nobody is signed in. */
export const getViewer = createServerFn({ method: "GET" }).handler(async (): Promise<Viewer | null> => {
  const actor = await identity.getActor(getRequest())
  if (!actor) {
    return null
  }
  const [users, organizations] = await Promise.all([identity.getUsers?.([actor.userId]), organizationsOf(actor.userId)])
  return {
    id: actor.userId,
    name: users?.[0]?.name ?? null,
    organization: organizations.find(({ id }) => id === actor.orgId) ?? null,
    organizations,
    isOwner: isOwner(actor),
    role: roleNameOf(actor.roles)
  }
})
