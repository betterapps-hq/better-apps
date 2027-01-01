import type { Person } from "./demo-people.server"
import { sampleDate } from "./sample-date.ts"

/** The sample organizations' ids. */
export const sampleOrgIds = { studio: "org-studio", bookkeeping: "org-bookkeeping" } as const

export type SampleOrg = keyof typeof sampleOrgIds

/** The sample organizations that the app adds on start. */
export const seedOrganizations = [
  {
    id: sampleOrgIds.studio,
    name: "Better Apps Studio",
    slug: "better-apps-studio",
    address: "410 Market Street\nSan Francisco, CA 94105",
    createdAt: sampleDate("2026-06-01")
  },
  {
    id: sampleOrgIds.bookkeeping,
    name: "Hopper Bookkeeping",
    slug: "hopper-bookkeeping",
    address: "27 Chapel Street\nNew Haven, CT 06510",
    createdAt: sampleDate("2026-07-13")
  }
]

/**
 * Who's in each one, with their role there. Grace is an accountant in one and owns the other by herself, so switching
 * changes what she can do too.
 */
export const seedMembers: { orgId: string; person: Person; role: string }[] = [
  { orgId: sampleOrgIds.studio, person: "ada", role: "owner" },
  { orgId: sampleOrgIds.studio, person: "grace", role: "accountant" },
  { orgId: sampleOrgIds.studio, person: "alan", role: "member" },
  { orgId: sampleOrgIds.bookkeeping, person: "grace", role: "owner" }
]
