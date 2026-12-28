import { form, invitation, member, user } from "@schema"
import { count, db, eq } from "void/db"
import { readBrand, type Brand } from "./brand.server"

/** What someone who's invited sees before they join. */
export interface OpenInvitation {
  id: string
  /** The address it's for. */
  email: string
  /** Who sent it. */
  from: string
  organization: Pick<Brand, "name" | "logoUrl">
  people: number
  forms: number
}

/** An invitation that can still be accepted, or `null`. Its id is known only to whoever has its link. */
export async function readInvitation(id: string): Promise<OpenInvitation | null> {
  const [found] = await db
    .select({ invitation, from: user.name })
    .from(invitation)
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(eq(invitation.id, id))
  if (!found || found.invitation.status !== "pending" || found.invitation.expiresAt <= new Date()) {
    return null
  }
  const { organizationId, email } = found.invitation
  const [{ name, logoUrl }, [people], [forms]] = await Promise.all([
    readBrand(organizationId),
    db.select({ all: count() }).from(member).where(eq(member.organizationId, organizationId)),
    db.select({ all: count() }).from(form).where(eq(form.orgId, organizationId))
  ])
  return {
    id,
    email,
    from: found.from,
    organization: { name, logoUrl },
    people: people?.all ?? 0,
    forms: forms?.all ?? 0
  }
}
