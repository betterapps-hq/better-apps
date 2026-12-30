import type { Actor, Identity, IdentityUser, UserProfile } from "better-apps"

/** Which of several users may be mentioned somewhere, such as whoever can see a thread. */
export type MentionCheck = (actors: readonly Actor[]) => readonly Actor[] | Promise<readonly Actor[]>

/** Where a mention is checked: the identity adapter, the organization it's in, and who may be mentioned there. */
export interface MentionScope {
  identity: Identity
  /** The organization of the record holding the mention, or `null` for apps without organizations. */
  orgId: string | null
  allowed: MentionCheck
}

/**
 * Splits mentioned users into those who may be mentioned and those dropped, such as users who can't see the record.
 * Users are built with one `getActorsFor` call, so users outside the organization are dropped. The author is skipped.
 */
export async function checkMentions(
  scope: MentionScope,
  userIds: readonly string[],
  authorId?: string
): Promise<{ allowed: string[]; dropped: string[] }> {
  const others = userIds.filter((id) => id !== authorId)
  if (others.length === 0) {
    return { allowed: [], dropped: [] }
  }
  const actors = await scope.identity.getActorsFor(others, scope.orgId)
  const allowed = new Set((await scope.allowed(actors)).map((actor) => actor.userId))
  return { allowed: others.filter((id) => allowed.has(id)), dropped: others.filter((id) => !allowed.has(id)) }
}

/**
 * Whether a search found someone only by a part of their email address. Suggesting them would let anyone who types work
 * out the rest of it, a letter at a time.
 */
function isFoundByPartOfEmail({ name, email }: IdentityUser, query: string): boolean {
  const text = query.trim().toLowerCase()
  const address = email?.toLowerCase() ?? ""
  return text !== "" && address !== text && address.includes(text) && !name?.toLowerCase().includes(text)
}

/**
 * Suggests users to mention as someone types: the identity adapter's search among the organization's members, keeping
 * only users who may be mentioned. It answers their names and pictures, never their email addresses, and an address
 * finds someone only when it's typed in full. Without `searchUsers`, there are no suggestions.
 */
export async function suggestMentions(scope: MentionScope, query: string, limit = 10): Promise<UserProfile[]> {
  const { identity, orgId } = scope
  if (!identity.searchUsers) {
    return []
  }
  // Asks for more than it returns, since some may be filtered out.
  const users = await identity.searchUsers(query, { orgId, limit: limit * 3 })
  const found = users.filter((user) => !isFoundByPartOfEmail(user, query))
  const actors = await identity.getActorsFor(
    found.map((user) => user.id),
    orgId
  )
  const allowed = new Set((await scope.allowed(actors)).map((actor) => actor.userId))
  return found
    .filter((user) => allowed.has(user.id))
    .slice(0, limit)
    .map(({ id, name, image }) => ({ id, name, image }))
}
