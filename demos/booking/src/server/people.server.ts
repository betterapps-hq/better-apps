import { member, organization, user } from "@schema"
import { asc, db, eq } from "void/db"

/** Someone who runs or hosts for an organization. */
export interface Person {
  id: string
  name: string
  email: string
  role: string
}

/** An organization's people, in the order they joined. */
export async function listPeople(orgId: string): Promise<Person[]> {
  return db
    .select({ id: user.id, name: user.name, email: user.email, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, orgId))
    .orderBy(asc(member.createdAt), asc(user.createdAt))
}

/** An organization as pages name it. */
export interface OrganizationSummary {
  id: string
  name: string
  slug: string
}

/** The organizations someone belongs to. */
export async function listOrganizations(userId: string): Promise<OrganizationSummary[]> {
  return db
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
}
