// Who joins a record's room. The app's server works it out from the request, so a page never says who it is.
import type { ActionContext, Actor, Author, SubjectRef } from "better-apps"
import type { Arrival } from "./adapter.js"
import { PresenceError } from "./errors.js"
import { cut, fits, limits } from "./limits.js"
import type { PresenceRules } from "./options.js"

/** What access checks read from a call. */
type Caller = Pick<ActionContext<unknown>, "actor" | "request" | "subjects" | "identity">

/** Whether the app's own rules let a user in, without anything shared with them, and whether they can see the record. */
async function joinsByRules(rules: PresenceRules, { subjects }: Caller, actor: Actor, ref: SubjectRef) {
  if (!(await subjects.canView(actor, ref))) {
    return { canView: false, canJoin: false }
  }
  // Every user of the app may see a public record, so only the app can say who among them is on its team.
  const canJoin = rules.canJoin ? await rules.canJoin({ actor, ...ref }) : !(await subjects.isPublic(ref))
  return { canView: true, canJoin }
}

/** Whether something shared with a visitor lets them in. */
async function joinsByShare(rules: PresenceRules, caller: Caller, ref: SubjectRef) {
  const { actor, request, subjects } = caller
  const { shares, author } = await subjects.getVisitor(ref, { actor, request })
  const { canJoinWhenShared } = rules
  const answers = canJoinWhenShared
    ? await Promise.all(shares.map(async (share) => canJoinWhenShared({ share, actor, ...ref })))
    : []
  return { canView: shares.length > 0, canJoin: answers.includes(true), author }
}

/** Who a caller joins as, or an error that says why they can't. */
async function visitorOf(rules: PresenceRules, caller: Caller, ref: SubjectRef): Promise<Author> {
  const { actor } = caller
  const own = actor ? await joinsByRules(rules, caller, actor, ref) : { canView: false, canJoin: false }
  if (actor && own.canJoin) {
    return { type: "user", userId: actor.userId }
  }
  const shared = await joinsByShare(rules, caller, ref)
  if (shared.canJoin && shared.author) {
    return shared.author
  }
  if (!actor) {
    throw new PresenceError("UNAUTHENTICATED", "Sign in to see who's here.")
  }
  throw own.canView || shared.canView
    ? new PresenceError("FORBIDDEN", "You can't see who's here.")
    : new PresenceError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
}

/** A picture's address, or `null` for one a page shouldn't load, or that's too long to pass around. */
function imageOf(image: string | null | undefined): string | null {
  const isAddress = image && (/^https?:\/\//i.test(image) || /^\/(?![/\\])/.test(image))
  return isAddress && fits(image, limits.imageBytes) ? image : null
}

/** Who a caller joins a record's room as. It refuses anyone the app's rules don't let in. */
export async function arrivalOf(
  rules: PresenceRules,
  caller: Caller,
  ref: SubjectRef
): Promise<Omit<Arrival, "tab" | "checkedAt" | "ttl">> {
  const visitor = await visitorOf(rules, caller, ref)
  if (visitor.type === "user") {
    const { userId } = visitor
    const users = (await caller.identity.getUsers?.([userId])) ?? []
    const user = users.find(({ id }) => id === userId)
    return {
      key: `user:${userId}`,
      type: "user",
      name: user?.name ? cut(user.name, limits.nameLength) : null,
      image: imageOf(user?.image),
      userId,
      limited: caller.actor?.anonymous === true
    }
  }
  const isGuest = visitor.type === "guest"
  return {
    key: `${isGuest ? "guest" : "external"}:${visitor.id ?? visitor.name}`,
    type: isGuest ? "guest" : "external",
    name: isGuest ? "" : cut(visitor.name, limits.nameLength),
    image: null,
    userId: null,
    limited: isGuest
  }
}
