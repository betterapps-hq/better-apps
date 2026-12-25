// What people may do in a space. Every space is a Better Auth organization, and these are its members' roles.
import type { Actor } from "better-apps"

/** The roles an invite can give, from the most to the least. Whoever starts a space is its `owner`. */
export const invitedRoles = ["writer", "commenter", "viewer"] as const

export type InvitedRole = (typeof invitedRoles)[number]
export type Role = InvitedRole | "owner"

export const roleNames: Readonly<Record<InvitedRole, string>> = {
  writer: "Can write",
  commenter: "Can comment",
  viewer: "Can view"
}

type Roles = Pick<Actor, "roles">

export const isOwner = ({ roles }: Roles) => roles.includes("owner")

export const canWrite = (actor: Roles) => isOwner(actor) || actor.roles.includes("writer")

export const canComment = (actor: Roles) => canWrite(actor) || actor.roles.includes("commenter")

/** Whether a role lets someone do more than the one they have. */
export const givesMore = (role: InvitedRole, current: Role) =>
  current !== "owner" && invitedRoles.indexOf(role) < invitedRoles.indexOf(current)
