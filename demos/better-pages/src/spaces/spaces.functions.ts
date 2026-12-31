import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import type { Actor } from "better-apps"
import { z } from "zod"
import { outcomeOf, RefusedError } from "../lib/outcome"
import type { MentionSummary } from "../mentions/mention"
import { listMentions, markSeen } from "../mentions/mentions.server"
import type { PageSummary } from "../pages/page"
import { listPages } from "../pages/pages.server"
import { identity } from "../server/app.server"
import type { Invitation } from "../server/features"
import { currentActor, currentOwner, currentWriter } from "../session/actor.server"
import { invitationOf, listSpaceLinks } from "./links.server"
import {
  addMember,
  findSpace,
  listMembers,
  listSpaces,
  peopleFor,
  type Member,
  type SpaceSummary
} from "./members.server"
import { givesMore, invitedRoles, type InvitedRole } from "./roles"
import {
  addSpace,
  changeRole,
  enterSpace,
  findInvitation,
  listHere,
  removeMember,
  resetLink,
  sendInvite,
  setRoleOf
} from "./spaces.server"

/** The space someone has open, with everything its lists show. */
export interface Space extends SpaceSummary {
  viewer: Member
  /** Every space the viewer is in. */
  spaces: SpaceSummary[]
  /** Its people, in the order they joined. */
  people: Member[]
  /** Its pages, the latest change first. */
  pages: PageSummary[]
  /** Where the viewer was mentioned, the latest first. */
  mentions: MentionSummary[]
}

export type SpaceAnswer =
  | { state: "in"; space: Space }
  /** Nobody is signed in. */
  | { state: "signed-out" }
  /** Whoever is signed in isn't in any space. */
  | { state: "nowhere" }

export const getSpace = createServerFn({ method: "GET" }).handler(async (): Promise<SpaceAnswer> => {
  const actor = await currentActor()
  if (!actor) {
    return { state: "signed-out" }
  }
  const spaces = await listSpaces(actor.userId)
  // Someone can be taken out of the space they had open.
  const orgId = actor.orgId ?? spaces[0]?.id
  if (!orgId) {
    return { state: "nowhere" }
  }
  if (!actor.orgId) {
    await enterSpace(getRequest(), actor.userId, orgId)
  }
  const [people, pages, mentions] = await Promise.all([
    listMembers(orgId),
    listPages(orgId),
    listMentions({ ...actor, orgId })
  ])
  const viewer = people.find(({ id }) => id === actor.userId)
  const space = spaces.find(({ id }) => id === orgId)
  return viewer && space
    ? { state: "in", space: { ...space, viewer, spaces, people: peopleFor(viewer, people), pages, mentions } }
    : { state: "nowhere" }
})

const name = z.string().trim().min(1).max(60)

/** Starts a space for whoever has an account, and opens it. */
export const createSpace = createServerFn({ method: "POST" })
  .validator(z.object({ name }))
  .handler(async ({ data }) =>
    outcomeOf(async () => {
      const actor = await currentActor()
      if (!actor || actor.anonymous) {
        throw new RefusedError("Sign in to start a space.")
      }
      await enterSpace(getRequest(), actor.userId, await addSpace(data.name, actor.userId))
      return null
    })
  )

const spaceId = z.string().min(1).max(64)

/** Opens another of the person's spaces. */
export const openSpace = createServerFn({ method: "POST" })
  .validator(z.object({ spaceId }))
  .handler(async ({ data }) => {
    const actor = await currentActor()
    return actor !== null && (await enterSpace(getRequest(), actor.userId, data.spaceId))
  })

/** Someone in the space behind an invite link. `place` counts who joined before them, which gives them their color. */
export interface JoinPerson extends Pick<Member, "id" | "name"> {
  place: number
}

/** Whether a link lets someone join. Not every one takes guests. */
const isOpenTo = <Link extends Pick<Invitation, "guests">>(link: Link | null, actor: Actor | null): link is Link =>
  link !== null && (!actor?.anonymous || link.guests)

/** What the page behind an invite link shows. */
export interface JoinDetails {
  space: SpaceSummary
  /** Whether anyone can join with only a name. */
  guests: boolean
  /** What the link lets people do, or `null` for someone in the space who comes without one. */
  role: InvitedRole | null
  /** Whoever started the space. */
  owner: string | null
  /** Who's in the space now, or everyone in it while nobody is. */
  people: JoinPerson[]
  isAnyoneHere: boolean
  /** The page to show beside the form: the one most people are writing, or the last one changed. */
  page: PageSummary | null
  /** Whether the visitor is in the space already. */
  isMember: boolean
  /** Whether the link lets someone in the space do more than they can now. */
  isUpgrade: boolean
  /** The name of whoever is signed in. */
  signedInAs: string | null
  /** The name someone used as a guest before. */
  guestName: string | null
}

export const getJoinDetails = createServerFn({ method: "GET" })
  .validator(z.object({ spaceId }))
  .handler(async ({ data }): Promise<JoinDetails | null> => {
    const request = getRequest()
    const actor = await currentActor()
    const [people, space] = await Promise.all([listMembers(data.spaceId), findSpace(data.spaceId)])
    const own = people.find(({ id }) => id === actor?.userId)
    const invitation = await findInvitation(request, actor, data.spaceId)
    if (!space || (!invitation && !own)) {
      return null
    }
    const guests = invitation?.guests === true
    const [here, pages, users] = await Promise.all([
      listHere(space.id).catch(() => []),
      guests ? listPages(space.id) : [],
      actor ? identity.getUsers?.([actor.userId]) : []
    ])
    const viewerName = users?.[0]?.name ?? null
    const hereIds = new Set(here.map(({ userId }) => userId))
    const everyone = people.map(({ id, name }, place) => ({ id, name, place }))
    const shown = everyone.filter(({ id }) => hereIds.has(id))
    const readersOf = (pageId: string) => here.filter((person) => person.pageId === pageId).length
    const [busiest = null] = pages.toSorted((one, other) => readersOf(other.id) - readersOf(one.id))
    return {
      space,
      guests,
      role: invitation?.role ?? null,
      owner: people.find(({ role }) => role === "owner")?.name ?? null,
      people: shown.length > 0 ? shown : everyone,
      isAnyoneHere: shown.length > 0,
      page: busiest,
      isMember: own !== undefined,
      isUpgrade: isOpenTo(invitation, actor) && own !== undefined && givesMore(invitation.role, own.role),
      signedInAs: actor?.anonymous ? null : viewerName,
      guestName: actor?.anonymous ? viewerName : null
    }
  })

/**
 * Puts whoever opened an invite link in its space, or lets them do more there when the link gives more than they have. A
 * guest signs in without an account first, and says their name.
 */
export const joinSpace = createServerFn({ method: "POST" })
  .validator(z.object({ spaceId, name: name.optional() }))
  .handler(async ({ data }): Promise<string | null> => {
    const request = getRequest()
    const actor = await currentActor()
    if (!actor) {
      return "Sign in to join this space."
    }
    const invitation = await findInvitation(request, actor, data.spaceId)
    if (!isOpenTo(invitation, actor)) {
      return "This link doesn’t work anymore. Ask for a new one."
    }
    if (actor.anonymous && data.name) {
      const { auth } = await import("../server/auth.server")
      await auth.api.updateUser({ body: { name: data.name }, headers: request.headers })
    }
    const own = (await listMembers(data.spaceId)).find(({ id }) => id === actor.userId)
    if (!own) {
      await addMember(data.spaceId, actor.userId, invitation.role)
    } else if (givesMore(invitation.role, own.role)) {
      await changeRole(data.spaceId, own.id, invitation.role)
    }
    await enterSpace(request, actor.userId, data.spaceId)
    return null
  })

export const setRole = createServerFn({ method: "POST" })
  .validator(z.object({ userId: z.string().max(64), role: z.enum(invitedRoles) }))
  .handler(async ({ data }) =>
    outcomeOf(async () => {
      const owner = await currentOwner()
      if (data.userId !== owner.userId) {
        await setRoleOf(owner, data.userId, data.role)
      }
      return null
    })
  )

export const removePerson = createServerFn({ method: "POST" })
  .validator(z.object({ userId: z.string().max(64) }))
  .handler(async ({ data }) =>
    outcomeOf(async () => {
      const owner = await currentOwner()
      if (data.userId !== owner.userId) {
        await removeMember(owner, data.userId)
      }
      return null
    })
  )

/** Gives the space's link for a role a new address. */
export const renewLink = createServerFn({ method: "POST" })
  .validator(z.object({ role: z.enum(invitedRoles) }))
  .handler(async ({ data }) =>
    outcomeOf(async () => {
      await resetLink(await currentWriter(), data.role)
      return null
    })
  )

/** Emails someone the space's link for a role. */
export const inviteByEmail = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.email().max(254), role: z.enum(invitedRoles) }))
  .handler(async ({ data }) =>
    outcomeOf(async () => {
      const actor = await currentWriter()
      const [space, users, links] = await Promise.all([
        findSpace(actor.orgId),
        identity.getUsers?.([actor.userId]),
        listSpaceLinks(actor, actor.orgId)
      ])
      const link = links.find((each) => invitationOf(each)?.role === data.role)
      if (!space || !link?.shortUrl || (link.expiresAt && link.expiresAt <= new Date())) {
        throw new RefusedError("The link has expired. Choose a later date for it, then send the invite.")
      }
      await sendInvite({ email: data.email, from: users?.[0]?.name ?? "Someone", space, url: link.shortUrl })
      return null
    })
  )

/** Notes that the viewer has looked at their mentions. */
export const markMentionsSeen = createServerFn({ method: "POST" }).handler(async () => {
  const actor = await currentActor()
  if (actor?.orgId) {
    await markSeen({ userId: actor.userId, orgId: actor.orgId })
  }
})
