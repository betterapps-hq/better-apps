/** Who a request acts for, as the identity adapter sees them. */
export interface Actor {
  userId: string
  /** The organization the user is acting in, or `null` for apps and users without organizations. */
  orgId: string | null
  /** The user's roles in that organization. */
  roles: readonly string[]
  /**
   * Whether the user signed in without saying who they are, such as with Better Auth's anonymous sign-in. They have a
   * user id, and nobody knows who's behind it. Left out for everyone else.
   */
  anonymous?: boolean | undefined
}

/**
 * Whether someone has the role `owner` or `admin` in the organization they're acting in. Features let these people
 * manage what belongs to an organization until the app says who does.
 */
export const isOrgAdmin = ({ roles }: Pick<Actor, "roles">): boolean =>
  roles.includes("owner") || roles.includes("admin")

/**
 * Whether someone is acting in the organization that owns a record, or nobody owns it. An actor's roles are the ones
 * they have in their own organization, so they say nothing about a record of another one, such as a public page.
 */
export const isInOwningOrg = (actor: Pick<Actor, "orgId">, orgId: string | null): boolean =>
  !orgId || actor.orgId === orgId

/** Who a write is attributed to. */
export type Author =
  | {
      /** `user`: a signed-in user. */
      type: "user"
      /** Their id. */
      userId: string
    }
  | {
      /**
       * `external`: someone outside the identity provider whom the app or a share vouches for, such as an email sender,
       * or the person a link was made for.
       */
      type: "external"
      /** What the app or the share calls them. */
      name: string
      /** One the app assigns, such as an email address, so features can tell that author's writes apart. */
      id?: string | undefined
    }
  | {
      /** `guest`: someone a share for anyone let in. */
      type: "guest"
      /** The one they typed, or `""` without one. Nobody checked it. */
      name: string
      /** Tells them apart from other guests on the same record. */
      id: string
    }
  | {
      /** `system`: the app itself, such as a sync job. */
      type: "system"
      /** What the app calls it. */
      name: string
      /** One the app assigns. */
      id?: string | undefined
    }

/** A user as the identity provider knows them. Features show other people a `UserProfile`. */
export interface IdentityUser {
  id: string
  /** What people know them by. `null` when the identity provider has no name for them. */
  name: string | null
  email?: string | null | undefined
  /** Whether the provider has checked that `email` is the user's. Without an answer, treat it as unchecked. */
  emailVerified?: boolean | undefined
  /** The address of their picture. */
  image?: string | null | undefined
}

/** A user's name and picture, as features show them to other people. Their email address isn't in it. */
export type UserProfile = Pick<IdentityUser, "id" | "name" | "image">

/** The members of an organization who have a role, as `listMembers` returns them. */
export interface RoleMembers {
  userIds: string[]
  /** Whether more members have the role, or may have it, than are listed. Then nobody can say how many there are. */
  hasMore: boolean
}

/** Reads users from the app's identity provider. Features never call the provider themselves. */
export interface Identity {
  /** The user a request acts for, or `null` when nobody is signed in. */
  getActor(request: Request): Promise<Actor | null>
  /**
   * Builds actors for users who aren't making the request, in one call, so a feature can check what, say, the people
   * mentioned in a comment can see. Users who aren't members of the organization are left out.
   */
  getActorsFor(userIds: readonly string[], orgId: string | null): Promise<Actor[]>
  /** Looks up names and avatars. Users that can't be found are left out. */
  getUsers?(userIds: readonly string[]): Promise<IdentityUser[]>
  /** Suggests users for a search, such as a mention, among an organization's members. */
  searchUsers?(query: string, options: { orgId: string | null; limit?: number | undefined }): Promise<IdentityUser[]>
  /**
   * Lists up to `limit` of an organization's members who have a role, so a feature can count everyone with it, such as
   * for a vote. It finds the role before it applies the limit. Without an organization, it lists users outside any.
   */
  listMembers?(options: { orgId: string | null; role: string; limit: number }): Promise<RoleMembers>
  /** The model of a local user table, such as Better Auth's `user`, so feature tables can reference it. */
  userTable?: string | undefined
}

/** How many users are looked up at once, under the 100 bound parameters that D1 takes. */
const lookupSize = 90

/**
 * Looks up users' names and pictures by id, for an answer that names them. Users that can't be found are left out, and
 * so is everything else the identity provider knows about them.
 */
export async function lookupProfiles(
  identity: Identity,
  userIds: Iterable<string>
): Promise<Record<string, UserProfile>> {
  const ids = [...new Set(userIds)].filter((id) => id !== "")
  const lists = Array.from({ length: Math.ceil(ids.length / lookupSize) }, (_, index) =>
    ids.slice(index * lookupSize, (index + 1) * lookupSize)
  )
  const found = await Promise.all(lists.map(async (list) => identity.getUsers?.(list) ?? []))
  return Object.fromEntries(found.flat().map(({ id, name, image }) => [id, { id, name, image }]))
}

/** The one user of an app without sign-in. */
export interface LocalUser {
  /** The default is `local`. */
  id?: string | undefined
  /** The default is `Local user`. */
  name?: string | undefined
  email?: string | null | undefined
  image?: string | null | undefined
  roles?: readonly string[] | undefined
}

/**
 * An identity for apps without sign-in, such as a local tool or an example app. Every request acts as the same user,
 * outside any organization.
 */
export function localIdentity(user: LocalUser = {}): Identity {
  const id = user.id ?? "local"
  const profile: IdentityUser = { id, name: user.name ?? "Local user", email: user.email, image: user.image }
  const actor: Actor = { userId: id, orgId: null, roles: user.roles ?? [] }
  return {
    getActor: async () => actor,
    getActorsFor: async (userIds, orgId) => (orgId === null && userIds.includes(id) ? [actor] : []),
    getUsers: async (userIds) => (userIds.includes(id) ? [profile] : []),
    searchUsers: async (query, { orgId }) => {
      const text = query.trim().toLowerCase()
      const matches = [profile.name, profile.email].some((value) => value?.toLowerCase().includes(text))
      return orgId === null && matches ? [profile] : []
    },
    listMembers: async ({ orgId, role, limit }) => {
      const hasRole = orgId === null && actor.roles.includes(role)
      return { userIds: hasRole && limit > 0 ? [id] : [], hasMore: hasRole && limit <= 0 }
    }
  }
}
