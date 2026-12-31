import type { PresenceSubjects } from "@better-apps/presence"
import type { TestUser } from "@better-apps/testing/identity"
import type { SubjectDefinition } from "better-apps"
import { z } from "zod"

export const users = [
  { id: "ada", name: "Ada Lovelace", orgId: "acme", roles: [] },
  { id: "bob", name: "Bob Babbage", orgId: "acme", roles: [] }
] as const satisfies readonly TestUser[]

export const subjects = {
  invoice: { getOrgId: () => "acme", canView: ({ actor }) => actor.orgId === "acme" }
} satisfies Record<string, SubjectDefinition>

export const presenceSubjects = {
  invoice: {
    sends: { userIds: true, typing: true, cursors: true, textSelections: true },
    metadata: z.object({ activeField: z.string().nullable() })
  }
} satisfies PresenceSubjects

export const secret = "a-test-secret-with-32-characters"
