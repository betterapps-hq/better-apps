import type { Actor } from "better-apps"
import { inArray } from "drizzle-orm"
import { user } from "./auth-schema"
import { db } from "./database.server"
import { sampleOrgIds, seedMembers } from "./seed-organizations"

export type Person = "ada" | "grace" | "alan"

const emails: Record<Person, string> = {
  ada: "ada@example.com",
  grace: "grace@example.com",
  alan: "alan@example.com"
}

/** The demo people's user ids, for writing sample data as them, or `null` when one of them is missing. */
export async function findDemoPeople(): Promise<Record<Person, string> | null> {
  const rows = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(inArray(user.email, Object.values(emails)))
  const idOf = (person: Person) => rows.find((row) => row.email === emails[person])?.id
  const [ada, grace, alan] = [idOf("ada"), idOf("grace"), idOf("alan")]
  return ada && grace && alan ? { ada, grace, alan } : null
}

/** One of the demo people as they act in the studio, with their role there. */
export const inStudio = (people: Record<Person, string>, person: Person): Actor => ({
  userId: people[person],
  orgId: sampleOrgIds.studio,
  roles: seedMembers.flatMap((each) =>
    each.orgId === sampleOrgIds.studio && each.person === person ? [each.role] : []
  )
})
