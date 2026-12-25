import { member, organization, user } from "@schema"
import { and, asc, db, eq, inArray } from "void/db"
import type { Role } from "./roles"

/** Someone in a space. */
export interface Member {
  id: string
  name: string
  /** `null` for a guest, who has no account. */
  email: string | null
  role: Role
}

export interface SpaceSummary {
  id: string
  name: string
}

/** A space's people, in the order they joined. */
export async function listMembers(orgId: string): Promise<Member[]> {
  const rows = await db
    .select({ id: user.id, name: user.name, email: user.email, isGuest: user.isAnonymous, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, orgId))
    .orderBy(asc(member.createdAt), asc(user.createdAt))
  return rows.map(({ isGuest, email, role, ...person }) => ({
    ...person,
    email: isGuest ? null : email,
    role: role as Role
  }))
}

/** The spaces someone is in, in the order they joined. */
export async function listSpaces(userId: string): Promise<SpaceSummary[]> {
  return db
    .select({ id: organization.id, name: organization.name })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
}

export async function findSpace(id: string): Promise<SpaceSummary | null> {
  const [found] = await db
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(eq(organization.id, id))
  return found ?? null
}

/** Puts someone in a space. Whoever is there already keeps the role they have. */
export async function addMember(orgId: string, userId: string, role: Role): Promise<void> {
  await db
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: orgId, userId, role, createdAt: new Date() })
    .onConflictDoNothing()
}

/** Gives one user the spaces of another who is about to go, except those they're in already. */
export async function moveMemberships(fromUserId: string, toUserId: string): Promise<void> {
  const own = db.select({ id: member.organizationId }).from(member).where(eq(member.userId, toUserId))
  await db.batch([
    db.delete(member).where(and(eq(member.userId, fromUserId), inArray(member.organizationId, own))),
    db.update(member).set({ userId: toUserId }).where(eq(member.userId, fromUserId))
  ])
}
