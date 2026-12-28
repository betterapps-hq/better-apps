import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { isDemo } from "../demo/demo.server"
import { demoPassword, demoPeople } from "../demo/demoPeople"
import { identity } from "../server/app.server"
import { auth } from "../server/auth.server"
import { readBrand } from "../server/brand.server"
import { freeZone, listOrganizations } from "../server/organization.server"
import { isManager } from "../server/roles"

/** Reads who's signed in and what's theirs, or `null` for anyone without an account. */
export const getViewer = createServerFn({ method: "GET" }).handler(async () => {
  const request = getRequest()
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session || ("isAnonymous" in session.user && session.user.isAnonymous)) {
    return null
  }
  const { id, name, email } = session.user
  const organizations = await listOrganizations(id)
  let orgId = session.session.activeOrganizationId
  if (!organizations.some((each) => each.id === orgId)) {
    // Someone who was removed from the one they had open goes on in another of theirs.
    orgId = organizations[0]?.id ?? null
    await auth.api.setActiveOrganization({ headers: request.headers, body: { organizationId: orgId } })
  }
  const [actor, brand] = await Promise.all([identity.getActor(request), orgId ? readBrand(orgId) : null])
  const roles = actor?.roles ?? []
  return {
    id,
    name,
    email,
    organizations,
    /** The organization they're in, or `null` before they have one. */
    organization: brand,
    /** Whether they run it, so they can delete, and change its people, brand and domains. */
    isManager: isManager({ roles }),
    isOwner: roles.includes("owner"),
    /** What free addresses end in. */
    freeZone
  }
})

export type Viewer = NonNullable<Awaited<ReturnType<typeof getViewer>>>

/** The sample accounts the sign-in page offers, or `null` where the demo is off. */
export const getDemoAccounts = createServerFn({ method: "GET" }).handler(async () =>
  isDemo ? { people: demoPeople, password: demoPassword } : null
)
