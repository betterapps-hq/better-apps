import { member, organization } from "@schema"
import type { Actor } from "better-apps"
import { and, db, eq } from "void/db"
import { sendEmail } from "void/email"
import { RefusedError } from "../lib/outcome"
import { app, rooms } from "../server/app.server"
import { auth } from "../server/auth.server"
import type { Invitation } from "../server/features"
import { spaceSubject } from "../subjects"
import { addMember, findSpace, type SpaceSummary } from "./members.server"
import { invitedRoles, type InvitedRole } from "./roles"

/** A space's name as the start of its link, such as `open-day`, with the accents taken off its letters. */
const slugOf = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "") || "space"

/** Starts a space with its owner and an invite link for each role, and returns its id. */
export async function addSpace(name: string, ownerId: string): Promise<string> {
  const id = crypto.randomUUID()
  await db.insert(organization).values({ id, name, slug: `${slugOf(name)}-${id.slice(0, 8)}`, createdAt: new Date() })
  await addMember(id, ownerId, "owner")
  const owner: Actor = { userId: ownerId, orgId: id, roles: ["owner"] }
  for (const role of invitedRoles) {
    const metadata: Invitation = { role, guests: true }
    await app.api.shortLinks.create(
      { code: slugOf(name), target: spaceSubject(id), owner: "org", grantsView: true, metadata },
      { actor: owner }
    )
  }
  return id
}

/** Opens one of someone's spaces, for all of the requests they make from then on. `false` when they aren't in it. */
export async function enterSpace(request: Request, userId: string, orgId: string): Promise<boolean> {
  const [found] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
  if (!found) {
    return false
  }
  await auth.api.setActiveOrganization({ body: { organizationId: orgId }, headers: request.headers })
  return true
}

/** The space a visitor's link is for and what the last one they opened gives them, or `null` when none works. */
export async function findInvitation(
  request: Request,
  actor: Actor | null,
  spaceId: string
): Promise<(Invitation & { space: SpaceSummary }) | null> {
  const [space, { shares }] = await Promise.all([
    findSpace(spaceId),
    app.subjects.getVisitor(spaceSubject(spaceId), { actor, request })
  ])
  const invitation = shares.at(-1)?.metadata as Invitation | null | undefined
  return space && invitation ? { ...invitation, space } : null
}

/** Changes what someone may do. The tabs they have open ask again, and learn of it. */
export async function changeRole(orgId: string, userId: string, role: InvitedRole): Promise<void> {
  await db
    .update(member)
    .set({ role })
    .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
  await askAgain(orgId, userId)
}

export async function removeMember(orgId: string, userId: string): Promise<void> {
  await db.delete(member).where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
  await askAgain(orgId, userId)
}

/** Everyone who has a space open, with the page each of them is on. */
export async function listHere(orgId: string): Promise<{ userId: string | null; pageId: string | null }[]> {
  const people = await app.api.presence.list(spaceSubject(orgId))
  return people.map(({ userId, metadata }) => ({
    userId,
    // The types don't say which room's metadata it is.
    pageId: metadata && "pageId" in metadata ? metadata.pageId : null
  }))
}

/** Closes someone's connections to a space and to the pages they have open in it, so access is checked again. */
async function askAgain(orgId: string, userId: string): Promise<void> {
  const { presence } = app.api
  const here = await listHere(orgId)
  const pageIds = new Set(here.flatMap((person) => (person.userId === userId && person.pageId) || []))
  await Promise.all([
    presence.disconnect({ ...spaceSubject(orgId), userId }),
    ...[...pageIds].flatMap((pageId) => [
      presence.disconnect({ subjectType: "page", subjectId: pageId, userId }),
      rooms.recheck(pageId)
    ])
  ])
}

interface InviteEmail {
  email: string
  from: string
  space: SpaceSummary
  url: string
}

export async function sendInvite({ email, from, space, url }: InviteEmail): Promise<void> {
  const { ok } = await sendEmail({
    to: { email },
    subject: `${from} invited you to ${space.name}`,
    text: `${from} invited you to ${space.name} on Better Pages.\n\nCome in here:\n${url}`
  })
  if (!ok) {
    throw new RefusedError("The invite couldn’t be sent. Copy the link and send it yourself.")
  }
}
