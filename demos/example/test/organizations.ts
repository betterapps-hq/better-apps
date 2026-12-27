// The organizations people are in, and how they come and go. Everyone starts in the studio.
import { member } from "../src/db/auth-schema"
import { sampleOrgIds } from "../src/db/seed-organizations"
import type { accountantRole, ownerRole } from "../src/roles"
import { db } from "./firstStart"
import { joinAs, signInAs, type Person, type Visitor } from "./visitor"

export const { studio, bookkeeping } = sampleOrgIds

type Role = typeof accountantRole | typeof ownerRole | "member"

/** Puts someone in an organization, as an invitation would, and opens it in their browser. */
export async function addTo(orgId: string, visitor: Visitor, role: Role = "member"): Promise<Visitor> {
  const session = await visitor.send("/api/auth/get-session")
  const { user } = (await session.json()) as { user: { id: string } }
  await db.insert(member).values({
    id: `${orgId}-${user.id}`,
    organizationId: orgId,
    userId: user.id,
    role,
    createdAt: new Date()
  })
  return switchTo(orgId, visitor)
}

/** Someone new in the studio. */
export const joinStudioAs = async (name: string, role?: Role) => addTo(studio, await joinAs(name), role)

/** Has Better Auth do something with someone's organizations. */
async function change(visitor: Visitor, action: "set-active" | "create", body: object): Promise<Visitor> {
  const response = await visitor.send(`/api/auth/organization/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    throw new Error(`Better Auth refused to ${action}: ${await response.text()}`)
  }
  return visitor
}

/** Opens another of someone's organizations in their browser, as the switcher does. */
export const switchTo = async (orgId: string, visitor: Visitor) =>
  change(visitor, "set-active", { organizationId: orgId })

/** A new browser of one of the three, with one of their organizations open. */
export const signInTo = async (orgId: string, person: Person) => switchTo(orgId, await signInAs(person))

/** Someone new who made an organization of their own, which has nothing in it. */
export const ownerOf = async (name: string, who: string) =>
  change(await joinAs(who), "create", { name, slug: crypto.randomUUID() })
