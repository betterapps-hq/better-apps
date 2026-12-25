import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { isDemo } from "../demo/demo.server"
import { demoPassword, demoPeople } from "../demo/demoPeople"
import { localNow } from "../scheduling/clock.server"
import { loadStudio } from "../scheduling/store.server"
import { identity } from "../server/app.server"
import { isManager } from "../server/features"
import { listOrganizations, listPeople, type OrganizationSummary, type Person } from "../server/people.server"

/** Who the host pages are for. */
export interface Viewer {
  id: string
  name: string
  email: string
  /** Whether they run the organization, so they can change everything in it. */
  isManager: boolean
  /** The organization they're in, or `null` before they have one. */
  organization: OrganizationSummary | null
  organizations: OrganizationSummary[]
  people: Person[]
  /** How many bookings wait for an answer. */
  toConfirm: number
}

/** Reads who's signed in, or `null` for a visitor or a guest without an account. */
export const getViewer = createServerFn({ method: "GET" }).handler(async (): Promise<Viewer | null> => {
  const actor = await identity.getActor(getRequest())
  if (!actor || actor.anonymous) {
    return null
  }
  const [users, organizations] = await Promise.all([
    identity.getUsers?.([actor.userId]),
    listOrganizations(actor.userId)
  ])
  const user = users?.[0]
  const { orgId } = actor
  const [people, studio] = orgId ? await Promise.all([listPeople(orgId), loadStudio(orgId)]) : [[], null]
  const now = localNow()
  return {
    id: actor.userId,
    name: user?.name ?? "You",
    email: user?.email ?? "",
    isManager: isManager(actor),
    organization: organizations.find(({ id }) => id === orgId) ?? null,
    organizations,
    people,
    toConfirm:
      studio?.bookings.flatMap(({ dates }) => dates).filter(({ status, end }) => status === "pending" && end > now)
        .length ?? 0
  }
})

/** The sample accounts the sign-in page offers, or `null` where the demo is off. */
export const getDemoAccounts = createServerFn({ method: "GET" }).handler(async () =>
  isDemo ? { people: demoPeople, password: demoPassword } : null
)
