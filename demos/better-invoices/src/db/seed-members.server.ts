import { member } from "./auth-schema"
import { db } from "./database.server"
import { findDemoPeople } from "./demo-people.server"
import { seedMembers, seedOrganizations } from "./seed-organizations"

/** Puts the demo people in the sample organizations, once they've signed up. */
export async function addSampleMembers(): Promise<void> {
  const people = await findDemoPeople()
  if (!people) {
    return
  }
  await db.insert(member).values(
    seedMembers.map(({ orgId, person, role }) => ({
      id: `${orgId}-${person}`,
      organizationId: orgId,
      userId: people[person],
      role,
      // From the day each organization was made, so people start in the first one they joined.
      createdAt: seedOrganizations.find(({ id }) => id === orgId)!.createdAt
    }))
  )
}
