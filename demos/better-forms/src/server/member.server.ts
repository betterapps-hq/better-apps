import type { Actor } from "better-apps"
import { identity } from "./app.server"

/** The person asking, who's in an organization. */
export type Member = Actor & { orgId: string }

/** Who a request is from, or `null` when they aren't in an organization. */
export async function readMember(request: Request): Promise<Member | null> {
  const actor = await identity.getActor(request)
  return !actor || actor.anonymous || actor.orgId === null ? null : { ...actor, orgId: actor.orgId }
}

/** Whether a request is from someone who's signed in, in an organization or not. */
export async function hasAccount(request: Request): Promise<boolean> {
  const actor = await identity.getActor(request)
  return actor !== null && !actor.anonymous
}
