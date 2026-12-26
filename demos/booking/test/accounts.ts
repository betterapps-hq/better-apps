// What Better Auth would say about the studio's people.
import { users, type UserId } from "./studio"

type Account = { id: UserId; name?: string; email?: string; anonymous?: boolean; orgId: string | null }

const accounts: readonly Account[] = users

const userOf = ({ id, name = "Anonymous", email = `${id}@guests.example.com`, anonymous = false }: Account) => ({
  id,
  name,
  email,
  isAnonymous: anonymous
})

/** Someone's session, or `null` for a visitor. */
export function sessionOf(who: UserId | null) {
  const account = accounts.find(({ id }) => id === who)
  return account
    ? { user: userOf(account), session: { userId: account.id, activeOrganizationId: account.orgId } }
    : null
}

/** An organization's people, as `getFullOrganization` lists them. */
export const membersOf = (orgId: string) =>
  users.flatMap((user) =>
    user.orgId === orgId ? { userId: user.id, role: user.roles[0], user: userOf(user as Account) } : []
  )
