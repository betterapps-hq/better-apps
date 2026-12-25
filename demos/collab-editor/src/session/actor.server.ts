import { getRequest } from "@tanstack/react-start/server"
import type { Actor } from "better-apps"
import { RefusedError } from "../lib/outcome"
import { identity } from "../server/app.server"
import { canWrite, isOwner } from "../spaces/roles"

/** Someone acting in the space they have open. */
export type SpaceActor = Actor & { orgId: string }

/** Whoever is asking, or `null` for a visitor. */
export const currentActor = async (): Promise<Actor | null> => identity.getActor(getRequest())

async function currentMember(allows: (actor: Actor) => boolean): Promise<SpaceActor> {
  const actor = await currentActor()
  if (!actor?.orgId) {
    throw new RefusedError("Sign in again to change this space.")
  }
  if (!allows(actor)) {
    throw new RefusedError("You can’t change this. Ask whoever started the space.")
  }
  return { ...actor, orgId: actor.orgId }
}

/** Whoever is asking, when they may write in the space they have open. */
export const currentWriter = async () => currentMember(canWrite)

/** Whoever is asking, when they started the space they have open. */
export const currentOwner = async () => currentMember(isOwner)
