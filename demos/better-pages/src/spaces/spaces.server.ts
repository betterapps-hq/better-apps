import { member, organization } from "@schema"
import type { Actor } from "better-apps"
import { and, db, eq } from "void/db"
import { sendEmail } from "void/email"
import { RefusedError } from "../lib/outcome"
import { listPages } from "../pages/pages.server"
import { app, rooms } from "../server/app.server"
import { auth } from "../server/auth.server"
import type { Invitation } from "../server/features"
import type { SpaceActor } from "../session/actor.server"
import { spaceSubject } from "../subjects"
import { addLink, resetLinks, slugOf } from "./links.server"
import { addMember, findSpace, type SpaceSummary } from "./members.server"
import { givesMore, invitedRoles, type InvitedRole } from "./roles"

/** Starts a space with its owner and an invite link for each role, and returns its id. */
export async function addSpace(name: string, ownerId: string): Promise<string> {
  const id = crypto.randomUUID()
  await db.insert(organization).values({ id, name, slug: `${slugOf(name)}-${id.slice(0, 8)}`, createdAt: new Date() })
  await addMember(id, ownerId, "owner")
  const owner: Actor = { userId: ownerId, orgId: id, roles: ["owner"] }
  for (const role of invitedRoles) {
    await addLink(owner, { id, name }, role)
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

const isPerson = (orgId: string, userId: string) => and(eq(member.organizationId, orgId), eq(member.userId, userId))

/** Changes what someone may do. The tabs they have open ask again, and learn of it. */
export async function changeRole(orgId: string, userId: string, role: InvitedRole): Promise<void> {
  await db.update(member).set({ role }).where(isPerson(orgId, userId))
  await askAgain(orgId, userId)
}

/**
 * Changes what someone else in the owner's space may do. When it's less, the links that give more get new addresses,
 * since whoever came in with one could use it again.
 */
export async function setRoleOf(owner: SpaceActor, userId: string, role: InvitedRole): Promise<void> {
  const [found] = await db.select({ role: member.role }).from(member).where(isPerson(owner.orgId, userId))
  const isLess = found !== undefined && invitedRoles.some((each) => each === found.role && givesMore(each, role))
  if (isLess) {
    await renewLinks(
      owner,
      invitedRoles.filter((each) => givesMore(each, role))
    )
  }
  await changeRole(owner.orgId, userId, role)
}

/** Takes someone out of the owner's space. Every link gets a new address first, so theirs doesn't let them back in. */
export async function removeMember(owner: SpaceActor, userId: string): Promise<void> {
  await renewLinks(owner, invitedRoles)
  await db.delete(member).where(isPerson(owner.orgId, userId))
  await askAgain(owner.orgId, userId)
}

/** Gives a role's link a new address. Whoever was looking at a page with the old one can't anymore. */
export async function resetLink(writer: SpaceActor, role: InvitedRole): Promise<void> {
  await renewLinks(writer, [role])
  await recheckPages(writer.orgId)
}

async function renewLinks(actor: SpaceActor, roles: readonly InvitedRole[]): Promise<void> {
  const space = await findSpace(actor.orgId)
  if (space) {
    await resetLinks(actor, space, roles)
  }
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
    ...[...pageIds].map(async (pageId) => presence.disconnect({ subjectType: "page", subjectId: pageId, userId })),
    recheckPages(orgId)
  ])
}

/**
 * Has every tab with one of a space's pages open ask again whether it may. All of its pages, since a tab can read one
 * without showing up in the space.
 */
async function recheckPages(orgId: string): Promise<void> {
  const pages = await listPages(orgId)
  if ("recheck" in rooms) {
    await Promise.all(pages.map(async ({ id }) => rooms.recheck(id)))
  }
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
