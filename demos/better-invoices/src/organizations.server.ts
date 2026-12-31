import { asc, eq } from "drizzle-orm"
import type { Approvers } from "./approval"
import { member, organization } from "./db/auth-schema"
import { db } from "./db/database.server"
import { identity } from "./identity.server"
import { accountantRole, ownerRole } from "./roles"

/** An organization as pages name it. */
export interface OrganizationSummary {
  id: string
  name: string
}

/** The organizations someone is in, in the order they joined them. */
export async function organizationsOf(userId: string): Promise<OrganizationSummary[]> {
  return db
    .select({ id: organization.id, name: organization.name })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt), asc(organization.name))
}

/** The members of an organization who have a role. */
export async function membersWith(orgId: string, role: string): Promise<string[]> {
  const { userIds = [] } = (await identity.listMembers?.({ orgId, role, limit: 100 })) ?? {}
  return userIds
}

/** The people an organization's approvals can ask, by the role they're asked for, with their names. */
export async function findApprovers(orgId: string): Promise<Approvers> {
  const [accountants, owners] = await Promise.all([membersWith(orgId, accountantRole), membersWith(orgId, ownerRole)])
  const users = (await identity.getUsers?.([...new Set([...accountants, ...owners])])) ?? []
  const names = new Map(users.map(({ id, name }) => [id, name]))
  const named = (userIds: string[]) => userIds.map((userId) => ({ userId, name: names.get(userId) ?? null }))
  return { [accountantRole]: named(accountants), [ownerRole]: named(owners) }
}
