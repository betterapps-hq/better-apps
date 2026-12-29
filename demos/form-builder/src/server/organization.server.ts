import { brand, form, member, organization } from "@schema"
import { asc, count, db, eq } from "void/db"
import { env } from "void/env"
import { app, linkHosts } from "./app.server"
import { auth } from "./auth.server"
import { readBrand, type Brand } from "./brand.server"
import { deleteForm, Refused } from "./forms.server"
import { isAmong } from "./isAmong"
import { linkAddress } from "./linkAddress"
import type { Member } from "./member.server"
import { brandType } from "./recordTypes"
import { appUrl } from "./url"

/** What free addresses end in, such as `btap.app`. */
export const freeZone = linkAddress(appUrl, env.FORMS_ZONE).zone

/** An organization in the menu that switches between them. */
export interface OrganizationChoice extends Pick<Brand, "name" | "color" | "logoUrl"> {
  id: string
  people: number
}

/** Someone's organizations, the one they joined first on top. */
export async function listOrganizations(userId: string): Promise<OrganizationChoice[]> {
  const joined = await db
    .select({ id: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt))
  const ids = joined.map(({ id }) => id)
  if (ids.length === 0) {
    return []
  }
  const [brands, counts] = await Promise.all([
    Promise.all(ids.map(readBrand)),
    db
      .select({ id: member.organizationId, people: count() })
      .from(member)
      .where(isAmong(member.organizationId, ids))
      .groupBy(member.organizationId)
  ])
  return brands.map(({ orgId, name, color, logoUrl }) => ({
    id: orgId,
    name,
    color,
    logoUrl,
    people: counts.find(({ id }) => id === orgId)?.people ?? 0
  }))
}

/** Whether nobody has a free address yet, such as `harbor-repair`. */
export async function isAddressFree(label: string): Promise<boolean> {
  const [taken] = await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, label))
  return !taken && (await linkHosts.hosts.resolve({ hostname: `${label}.${freeZone}` })) === null
}

/** Makes an organization that whoever asks owns, with a free address for its forms, and switches to it. */
export async function startOrganization(name: string, label: string, headers: Headers): Promise<string> {
  if (!(await isAddressFree(label))) {
    throw new Refused("Someone has that address already. Try another.")
  }
  const made = await auth.api.createOrganization({ headers, body: { name, slug: label } })
  try {
    await app.api.domains.add({ kind: "subdomain", label, orgId: made.id })
  } catch (error) {
    // Without its address it would be half an organization, so they get to pick another.
    await db.delete(organization).where(eq(organization.id, made.id))
    throw error
  }
  return made.id
}

export interface TeamPerson {
  id: string
  /** What they are in this organization, which is what's changed or removed. */
  memberId: string
  name: string
  email: string
  role: string
}

export interface Invitation {
  id: string
  email: string
  role: string
  createdAt: Date
}

/** Who's in the organization, and who's been invited. */
export async function readTeam(headers: Headers): Promise<{ people: TeamPerson[]; invitations: Invitation[] }> {
  const found = await auth.api.getFullOrganization({ headers })
  const now = Date.now()
  return {
    people: (found?.members ?? []).map(({ id, userId, role, user }) => ({
      id: userId,
      memberId: id,
      name: user.name,
      email: user.email,
      role
    })),
    invitations: (found?.invitations ?? [])
      .filter(({ status, expiresAt }) => status === "pending" && new Date(expiresAt).getTime() > now)
      .map(({ id, email, role, createdAt }) => ({ id, email, role: role ?? "member", createdAt: new Date(createdAt) }))
  }
}

/** Deletes everything in an organization. Photos and private links go right after. */
export async function eraseOrganization(owner: Member): Promise<void> {
  const { orgId } = owner
  for (const { id } of await db.select({ id: form.id }).from(form).where(eq(form.orgId, orgId))) {
    await deleteForm(owner, id)
  }
  await app.api.domains.removeAll({ orgId })
  while (!(await app.api.webhooks.removeOrganization({ orgId })).done) {
    // It takes a part at a time.
  }
  let isDone = false
  while (!isDone) {
    isDone = (await app.api.attachments.removeSubject({ subjectType: brandType, subjectId: orgId })).done
  }
  await db.delete(brand).where(eq(brand.orgId, orgId))
}

/** Deletes an organization, which erases everything in it first. */
export async function deleteOrganization(asking: Member, headers: Headers): Promise<void> {
  if (!asking.roles.includes("owner")) {
    throw new Refused("Only an owner can delete an organization.")
  }
  await auth.api.deleteOrganization({ headers, body: { organizationId: asking.orgId } })
  // They go on in another organization of theirs, if they have one.
  const [next] = await db
    .select({ id: member.organizationId })
    .from(member)
    .where(eq(member.userId, asking.userId))
    .orderBy(asc(member.createdAt))
    .limit(1)
  if (next) {
    await auth.api.setActiveOrganization({ headers, body: { organizationId: next.id } })
  }
}
