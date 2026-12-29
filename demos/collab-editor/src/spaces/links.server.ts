// A space's invite links, one for each role.
import type { ShortLink } from "@better-apps/short-links"
import type { Actor } from "better-apps"
import { app } from "../server/app.server"
import type { Invitation } from "../server/features"
import { spaceSubject } from "../subjects"
import type { SpaceSummary } from "./members.server"
import { invitedRoles, type InvitedRole } from "./roles"

/** A space's name as the start of its links, such as `open-day`, with the accents taken off its letters. */
export const slugOf = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{Mark}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "") || "space"

/** What a link invites people to. `null` for one that somebody made without saying so, which lets nobody in. */
export const invitationOf = (link: Pick<ShortLink, "metadata">) => link.metadata as Invitation | null

const givesRole = (link: ShortLink, role: InvitedRole) => invitationOf(link)?.role === role

/** Makes a new link for a role. One that takes the place of another keeps what was chosen for it. */
export async function addLink(actor: Actor, space: SpaceSummary, role: InvitedRole, old?: ShortLink): Promise<void> {
  const metadata: Invitation = { role, guests: (old && invitationOf(old)?.guests) ?? true }
  // A link has to end later than now, so the new one of a link that has expired works for a second.
  const expiresAt = old?.expiresAt ? new Date(Math.max(old.expiresAt.getTime(), Date.now() + 1000)) : undefined
  const { link } = await app.api.shortLinks.create(
    { code: slugOf(space.name), target: spaceSubject(space.id), owner: "org", grantsView: true, metadata, expiresAt },
    { actor }
  )
  if (old && !old.enabled) {
    // Every link starts turned on.
    await app.api.shortLinks.update({ linkId: link.id, enabled: false }, { actor })
  }
}

/** Every link to a space, the newest first, also those that people made without the app's own pages. */
export async function listSpaceLinks(actor: Actor, spaceId: string): Promise<ShortLink[]> {
  const all: ShortLink[] = []
  let cursor: string | undefined
  do {
    const page = await app.api.shortLinks.list({ ...spaceSubject(spaceId), cursor }, { actor })
    all.push(...page.links)
    cursor = page.cursor ?? undefined
  } while (cursor)
  return all
}

/** Gives roles a new link. Nobody comes in with an old one again, or looks at a page with it. */
export async function resetLinks(actor: Actor, space: SpaceSummary, roles: readonly InvitedRole[]): Promise<void> {
  const old = (await listSpaceLinks(actor, space.id)).filter((link) => roles.some((role) => givesRole(link, role)))
  for (const role of invitedRoles.filter((each) => roles.includes(each))) {
    await addLink(
      actor,
      space,
      role,
      old.find((link) => givesRole(link, role))
    )
  }
  await Promise.all(old.map(async ({ id }) => app.api.shortLinks.remove({ linkId: id }, { actor })))
}
