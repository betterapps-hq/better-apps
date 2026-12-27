import type { Actor, Identity, IdentityUser } from "better-apps"

/** A condition in a query through Better Auth's database adapter. */
export interface BetterAuthWhere {
  field: string
  value: string | string[]
  operator?: "eq" | "in" | "contains" | undefined
  connector?: "AND" | "OR" | undefined
  mode?: "sensitive" | "insensitive" | undefined
}

/** The reads the identity makes through Better Auth's database adapter, whichever database it runs on. */
export interface BetterAuthDatabase {
  findOne<T>(data: { model: string; where: BetterAuthWhere[] }): Promise<T | null>
  findMany<T>(data: {
    model: string
    where?: BetterAuthWhere[] | undefined
    select?: string[] | undefined
    sortBy?: { field: string; direction: "asc" | "desc" } | undefined
    limit?: number | undefined
    offset?: number | undefined
  }): Promise<T[]>
  count(data: { model: string; where?: BetterAuthWhere[] | undefined }): Promise<number>
}

/** The parts of a Better Auth instance, the one `betterAuth()` returns, that the identity reads. */
export interface BetterAuthInstance {
  // `object &` keeps an app's options assignable when they set neither field.
  options: object & {
    user?: { modelName?: string | undefined } | undefined
    plugins?: readonly { id: string }[] | undefined
  }
  api: {
    getSession(context: {
      headers: Headers
      query?: { disableRefresh?: boolean | undefined } | undefined
      asResponse?: false | undefined
      returnHeaders?: false | undefined
    }): Promise<{
      user: { id: string; isAnonymous?: boolean | null | undefined }
      session: { userId: string; activeOrganizationId?: string | null | undefined }
    } | null>
  }
  $context: Promise<{ adapter: BetterAuthDatabase }>
}

/** Options for `betterAuthIdentity`. */
export interface BetterAuthIdentityOptions {
  /**
   * Whether `searchUsers` with no organization searches every user. The default is true without the organization
   * plugin, for apps without organizations, and false with it, so nobody outside an organization can look through every
   * user's name and email.
   */
  searchOutsideOrgs?: boolean | undefined
}

// Better Auth's user and member models, the fields the identity reads.
interface UserRow {
  id: string
  name: string
  email: string
  emailVerified?: boolean | null | undefined
  image?: string | null | undefined
  /** Only with the anonymous plugin. */
  isAnonymous?: boolean | null | undefined
}

interface MemberRow {
  userId: string
  role: string
}

// Cloudflare D1 binds at most 100 parameters per statement, so ids are queried 90 at a time, leaving room for the rest.
const idsPerQuery = 90
// A search reads an organization of up to this many members in full, and reads at most this many users in a larger one.
const searchedInFull = 1000
const membersPerPage = 100

/**
 * An identity that reads users from a Better Auth instance: the signed-in user from the request's session, and, with
 * the organization plugin, the session's active organization and the member's roles in it. With the anonymous plugin,
 * people who signed in without an account are `anonymous`. It never writes sessions, so sign-in, refresh and sign-out
 * stay with Better Auth.
 */
export function betterAuthIdentity(auth: BetterAuthInstance, options: BetterAuthIdentityOptions = {}): Identity {
  const hasPlugin = (id: string) => auth.options.plugins?.some((plugin) => plugin.id === id) ?? false
  const organizations = hasPlugin("organization")
  const userFields = [
    "id",
    "name",
    "email",
    "emailVerified",
    "image",
    ...(hasPlugin("anonymous") ? ["isAnonymous"] : [])
  ]
  const searchOutsideOrgs = options.searchOutsideOrgs ?? !organizations
  const database = async () => (await auth.$context).adapter

  const findUsers = async (db: BetterAuthDatabase, ids: readonly string[]) => {
    const pages = await Promise.all(
      chunk(ids, idsPerQuery).map((page) =>
        db.findMany<UserRow>({
          model: "user",
          where: [{ field: "id", operator: "in", value: page }],
          select: userFields,
          limit: page.length
        })
      )
    )
    return new Map(pages.flat().map((user) => [user.id, user]))
  }

  const findMembers = async (db: BetterAuthDatabase, orgId: string, ids: readonly string[]) => {
    const pages = await Promise.all(
      chunk(ids, idsPerQuery).map((page) =>
        db.findMany<MemberRow>({
          model: "member",
          where: [
            { field: "organizationId", value: orgId },
            { field: "userId", operator: "in", value: page }
          ],
          select: ["userId", "role"],
          limit: page.length
        })
      )
    )
    return new Map(pages.flat().map((member) => [member.userId, member]))
  }

  return {
    getActor: async (request) => {
      // Refreshing would write a cookie that never reaches the browser, so the session is only read.
      const result = await auth.api.getSession({ headers: request.headers, query: { disableRefresh: true } })
      if (!result) {
        return null
      }
      const orgId = result.session.activeOrganizationId
      if (!orgId || !organizations) {
        return toActor(result.user)
      }
      const db = await database()
      const member = await db.findOne<MemberRow>({
        model: "member",
        where: [
          { field: "organizationId", value: orgId },
          { field: "userId", value: result.user.id }
        ]
      })
      // A session can name an organization the user has since left. They act outside it until they choose another.
      return member ? toActor(result.user, { orgId, role: member.role }) : toActor(result.user)
    },
    getActorsFor: async (userIds, orgId) => {
      const ids = unique(userIds)
      if (ids.length === 0 || (orgId !== null && !organizations)) {
        return []
      }
      const db = await database()
      if (orgId === null) {
        const users = await findUsers(db, ids)
        return ids.flatMap((id) => {
          const user = users.get(id)
          return user ? [toActor(user)] : []
        })
      }
      const [users, members] = await Promise.all([findUsers(db, ids), findMembers(db, orgId, ids)])
      return ids.flatMap((id) => {
        const user = users.get(id)
        const member = members.get(id)
        return user && member ? [toActor(user, { orgId, role: member.role })] : []
      })
    },
    getUsers: async (userIds) => {
      const ids = unique(userIds)
      if (ids.length === 0) {
        return []
      }
      const users = await findUsers(await database(), ids)
      return ids.flatMap((id) => {
        const user = users.get(id)
        return user ? [toProfile(user)] : []
      })
    },
    searchUsers: async (query, { orgId, limit = 10 }) => {
      if (limit <= 0 || (orgId === null ? !searchOutsideOrgs : !organizations)) {
        return []
      }
      const text = query.trim().toLowerCase()
      const db = await database()
      const byText = (offset: number, pageLimit: number) =>
        db.findMany<UserRow>({
          model: "user",
          where: text
            ? [
                { field: "name", operator: "contains", value: text, mode: "insensitive", connector: "OR" },
                { field: "email", operator: "contains", value: text, mode: "insensitive", connector: "OR" }
              ]
            : [],
          select: userFields,
          sortBy: { field: "name", direction: "asc" },
          limit: pageLimit,
          offset
        })
      // Reads the users the database finds, a page at a time, until enough of them are kept.
      const searchByText = async (pageLimit: number, keep: (users: UserRow[]) => Promise<UserRow[]>) => {
        const found: IdentityUser[] = []
        for (let offset = 0; offset < searchedInFull && found.length < limit; offset += pageLimit) {
          const users = await byText(offset, pageLimit)
          const kept = await keep(users.filter((user) => !isFoundByMadeUpEmail(user, text)))
          found.push(...kept.slice(0, limit - found.length).map(toProfile))
          if (users.length < pageLimit) {
            break
          }
        }
        return found
      }
      if (orgId === null) {
        return searchByText(Math.max(limit, idsPerQuery), async (users) => users)
      }
      // The organization's members and the name match can't go in one query, because Better Auth's adapters don't all
      // group an AND with ORs the same way. So a search reads one side a page at a time and checks the other.
      const inOrg = [{ field: "organizationId", value: orgId }]
      const members = await db.count({ model: "member", where: inOrg })
      if (!text || members <= searchedInFull) {
        // Reads the members and keeps those whose name or email matches, until it has enough.
        const found: IdentityUser[] = []
        for (let offset = 0; offset < members && found.length < limit; offset += idsPerQuery) {
          const page = await db.findMany<{ userId: string }>({
            model: "member",
            where: inOrg,
            // Sorting by a column that isn't selected fails on some adapters.
            select: ["id", "userId"],
            sortBy: { field: "id", direction: "asc" },
            limit: idsPerQuery,
            offset
          })
          const users = await findUsers(
            db,
            page.map((member) => member.userId)
          )
          const matches = [...users.values()]
            .filter((user) => includesText(user.name, text) || includesText(user.email, text))
            .filter((user) => !isFoundByMadeUpEmail(user, text))
            .sort((a, b) => a.name.localeCompare(b.name))
          found.push(...matches.slice(0, limit - found.length).map(toProfile))
        }
        return found
      }
      // A larger organization would take too many reads, so the database finds the users whose name or email matches,
      // and the members among them are kept. A short query that matches over 1,000 users can miss some members; a
      // longer one narrows it.
      return searchByText(idsPerQuery, async (users) => {
        const inThisOrg = await findMembers(
          db,
          orgId,
          users.map((user) => user.id)
        )
        return users.filter((user) => inThisOrg.has(user.id))
      })
    },
    listMembers: async ({ orgId, role, limit }) => {
      // Only members of an organization have roles.
      if (orgId === null || !organizations) {
        return { userIds: [], hasMore: false }
      }
      const db = await database()
      const userIds: string[] = []
      // Several roles are one string, so the database finds the members whose string has the role's name anywhere in it,
      // and each is read role by role.
      for (let offset = 0; userIds.length <= limit; offset += membersPerPage) {
        const page = await db.findMany<MemberRow>({
          model: "member",
          where: [
            { field: "organizationId", value: orgId },
            { field: "role", operator: "contains", value: role }
          ],
          select: ["id", "userId", "role"],
          sortBy: { field: "id", direction: "asc" },
          limit: membersPerPage,
          offset
        })
        userIds.push(...page.filter((member) => parseRoles(member.role).includes(role)).map((member) => member.userId))
        if (page.length < membersPerPage) {
          break
        }
      }
      return { userIds: userIds.slice(0, limit), hasMore: userIds.length > limit }
    },
    userTable: auth.options.user?.modelName ?? "user"
  }
}

/** The actor a user is, in an organization with their roles there, or outside any organization. */
function toActor(user: Pick<UserRow, "id" | "isAnonymous">, member?: { orgId: string; role: string }): Actor {
  return {
    userId: user.id,
    orgId: member?.orgId ?? null,
    roles: member ? parseRoles(member.role) : [],
    ...(user.isAnonymous === true ? { anonymous: true } : {})
  }
}

/** Better Auth's organization plugin stores several roles as one comma-separated string. */
function parseRoles(role: string): string[] {
  return unique(
    role
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
  )
}

/**
 * Whether a search found someone only by an email address that was made up for them, which says nothing about who they
 * are. Better Auth makes one up for people without an account, and for those whose sign-in service shares no address.
 */
function isFoundByMadeUpEmail(user: UserRow, text: string): boolean {
  // An app can choose what guests' addresses look like. The others are under `.invalid`, where nobody can have a real one.
  const isMadeUp = user.isAnonymous === true || user.email.toLowerCase().endsWith(".invalid")
  return isMadeUp && includesText(user.email, text) && !includesText(user.name, text)
}

/** Whether a value has the text in it, ignoring the value's case. */
function includesText(value: string, text: string): boolean {
  return value.toLowerCase().includes(text)
}

function toProfile(user: UserRow): IdentityUser {
  return {
    id: user.id,
    name: user.name || null,
    email: user.email,
    emailVerified: user.emailVerified === true,
    image: user.image ?? null
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}
