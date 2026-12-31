// What Better Auth would say about the studio's people. What it does itself is in `src/server/auth.d1.test.ts`.
import { demoPassword } from "../src/demo/demoPeople"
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

const organizations = [
  { id: "hollis-street", name: "Hollis Street Music", slug: "hollis-street" },
  { id: "globex", name: "Globex", slug: "globex" }
]

/** The organizations someone can switch between. Ada is in both. */
export const organizationsOf = (who: UserId | null) =>
  organizations.filter(
    ({ id }) => who === "ada" || accounts.some((account) => account.id === who && account.orgId === id)
  )

/** An organization with its people, as `getFullOrganization` has it. */
export const fullOrganization = (who: UserId | null) => {
  const orgId = accounts.find(({ id }) => id === who)?.orgId
  return {
    ...organizations.find(({ id }) => id === orgId)!,
    members: users.flatMap((user) =>
      user.orgId === orgId ? { userId: user.id, role: user.roles[0], user: userOf(user as Account) } : []
    )
  }
}

/** What a sign-in, a new account or a switch does to who's looking, or why it's refused. */
export function changeAccount(who: UserId | null, path: string, body: { email?: string; password?: string }) {
  if (path === "/sign-in/anonymous") {
    // Someone without an account books as Robin.
    return { who: "robin" as const }
  }
  if (path === "/sign-in/email") {
    const account = accounts.find(({ email }) => email === body.email)
    return account && body.password === demoPassword ? { who: account.id } : { refused: "Invalid email or password" }
  }
  if (path === "/sign-up/email") {
    return { who: "noor" as const }
  }
  return { who: path === "/sign-out" ? null : who }
}
