import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { isDemo } from "../demo/demo.server"
import { demoPassword, demoPeople } from "../demo/demoPeople"
import { api } from "../server/app.server"
import { auth } from "../server/auth.server"
import { bookingSite } from "../server/records.server"
import { isManager } from "../server/schedulingRules"

/** Reads who's signed in and what's theirs, or `null` for a visitor or a guest without an account. */
export const getViewer = createServerFn({ method: "GET" }).handler(async () => {
  const { headers } = getRequest()
  const session = await auth.api.getSession({ headers })
  if (!session || session.user.isAnonymous) {
    return null
  }
  const { id, name, email } = session.user
  const isInOrganization = Boolean(session.session.activeOrganizationId)
  const [organizations, organization, { schedules }, { locations }] = await Promise.all([
    auth.api.listOrganizations({ headers }),
    isInOrganization ? auth.api.getFullOrganization({ headers }) : null,
    api.scheduling.listSchedules(),
    isInOrganization ? api.locations.list() : { locations: [] }
  ])
  const people = organization?.members.map(({ userId, role, user }) => ({ ...user, id: userId, role })) ?? []
  return {
    id,
    name,
    email,
    /** The organization they're in, or `null` before they have one. */
    organization: organization && {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      /** Where its booking pages are. */
      site: await bookingSite(organization.id)
    },
    organizations: organizations.map((each) => ({ id: each.id, name: each.name, slug: each.slug })),
    people,
    /** Whether they run the organization, so they can change its locations and everyone's hours. */
    isManager: isManager({ roles: people.find((person) => person.id === id)?.role.split(",") ?? [] }),
    /** Where the organization teaches, with each place's hours and rooms. */
    locations,
    /** The time zone of their hours, or `null` before they have any. */
    timeZone: schedules.find(({ isDefault }) => isDefault)?.timeZone ?? null
  }
})

/** The sample accounts the sign-in page offers, or `null` where the demo is off. */
export const getDemoAccounts = createServerFn({ method: "GET" }).handler(async () =>
  isDemo ? { people: demoPeople, password: demoPassword } : null
)
