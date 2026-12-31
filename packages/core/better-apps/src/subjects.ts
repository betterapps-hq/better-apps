import type { DatabaseAdapter } from "@better-apps/core"
import { BetterAppsError } from "./errors.js"
import { guestId } from "./guest.js"
import type { Actor, Author, Identity } from "./identity.js"
import type { ErrorContext } from "./outbox.js"

/** A record features attach things to, such as an invoice: its subject type and id. */
export interface SubjectRef {
  subjectType: string
  subjectId: string
}

/** A subject, and the signed-in user asking about it. */
export interface SubjectArgs extends SubjectRef {
  actor: Actor
}

/** A subject, and who's asking about it: a signed-in user, or `null` for a signed-out visitor. */
export interface SubjectCheck extends SubjectRef {
  actor: Actor | null
  /**
   * The request the person asking made, so access it carries, such as a share link they opened, counts too. Pass it
   * only when the check is about that person, and leave it out for writes.
   */
  request?: Request | null | undefined
}

/** Options for a single `canView` check. */
export interface ViewOptions {
  /** The request the person asking made, so shares it carries count. See `SubjectCheck.request`. */
  request?: Request | null | undefined
}

/** Who `getVisitor` is about: the signed-in user, or `null`, and the request they made. */
export interface VisitorOptions {
  actor: Actor | null
  /** The request the visitor made. Without it, nothing counts as shared with them. */
  request?: Request | null | undefined
}

/** Something that lets a visitor see a record besides the app's rules, such as a link they opened. */
export interface Share {
  /** Whatever the app stored with it, such as whether it lets people comment. Better Apps never acts on it. */
  metadata: Readonly<Record<string, unknown>> | null
  /**
   * The person it was made for, or `null` for anyone. Features tell people apart by the `id`, so it must differ from the
   * `id` of anyone else the app names as an `external` author.
   */
  person: { id: string; name: string; email?: string | undefined } | null
}

/** Who's visiting a record, and what was shared with them. */
export interface Visitor {
  /**
   * What was shared with them on this record, the latest last. Empty when nothing was. When shares name several people,
   * only the latest person's are here, beside the ones for anyone.
   */
  shares: readonly Share[]
  /**
   * Who their writes belong to: the signed-in user, else the person a share was made for, else a guest a share for anyone
   * let in. `null` for someone unknown, such as a visitor to a public page.
   */
  author: Author | null
}

/** A subject a feature's grants are asked about, and whose request it is. */
export interface GrantCheck extends SubjectRef {
  /** The signed-in user who made the request, or `null` for a signed-out visitor. */
  actor: Actor | null
  request: Request
}

/** What a feature's grants receive besides the checks. */
export interface GrantArgs {
  /**
   * Reports an error the grants recovered from, such as a lookup that failed and so granted nothing, to the app's
   * `onError`, named as the feature's, handing the report to a checked request's `waitUntil` when one has it. It never
   * throws, and it doesn't wait for the report.
   */
  reportError: (error: unknown) => void
}

/**
 * What requests carry besides the app's rules, such as a share link a visitor opened, which a feature declares as its
 * `grants`. It only counts in checks that pass the request. A share lets its visitor see the record, and anything more
 * takes a rule the app wrote.
 */
export interface SubjectGrants {
  /**
   * What's shared through each check's request, in the same order: a list for each check, the latest share last, and
   * empty when nothing is. It's called once for many checks, with every request in them, such as one per live
   * connection, so it can read what they all carry in one query. The same subject, request and actor are asked about
   * once.
   */
  getShares(
    checks: readonly GrantCheck[],
    args: GrantArgs,
    context: SubjectContext
  ): readonly (readonly Share[])[] | Promise<readonly (readonly Share[])[]>
}

/** A feature's grants, and the feature they're reported as. */
interface FeatureGrants {
  feature: string
  grants: SubjectGrants
}

/** What subject checks receive besides their arguments, for subject types that read Better Apps' own tables. */
export interface SubjectContext {
  db: DatabaseAdapter
  identity: Identity
  /** The app's subjects, for a subject type whose access follows another's, such as a comment's its thread's. */
  subjects: Subjects
}

/**
 * A kind of record features attach things to, such as `invoice`. The app answers who can see one, and every feature
 * enforces that answer on what it attaches, such as comments, reactions and attachments.
 */
export interface SubjectDefinition {
  /** Whether a signed-in user can see the subject, and so what features attach to it. */
  canView: (args: SubjectArgs, context: SubjectContext) => boolean | Promise<boolean>
  /**
   * `canView` for many user and subject pairs at once, in the same order, for lists, badges and mention checks. Apps
   * whose check is a query answer it in one. The default runs `canView` for each pair, concurrently.
   */
  canViewMany?:
    | ((pairs: readonly SubjectArgs[], context: SubjectContext) => readonly boolean[] | Promise<readonly boolean[]>)
    | undefined
  /**
   * The organization that owns the subject, which features store with what they attach so subject ids repeated across
   * organizations never mix. Required when the identity adapter reports organizations.
   */
  getOrgId?: ((ref: SubjectRef, context: SubjectContext) => string | null | Promise<string | null>) | undefined
  /**
   * `getOrgId` for many subjects at once, in the same order, for lists. Apps whose lookup is a query answer it in one.
   * The default runs `getOrgId` for each subject, concurrently.
   */
  getOrgIds?:
    | ((
        refs: readonly SubjectRef[],
        context: SubjectContext
      ) => readonly (string | null)[] | Promise<readonly (string | null)[]>)
    | undefined
  /**
   * Whether only some people in its organization can see the subject, such as a thread for staff, so what happens to it
   * isn't for everyone there. Answer `true` for one that's gone. The default is that none is.
   */
  isRestricted?: ((ref: SubjectRef, context: SubjectContext) => boolean | Promise<boolean>) | undefined
  /** Lets signed-out visitors see the subject: `true` for every one, or a check per subject. Nobody, by default. */
  publicRead?: boolean | ((ref: SubjectRef, context: SubjectContext) => boolean | Promise<boolean>) | undefined
  /**
   * `publicRead` for many subjects at once, in the same order, for lists that signed-out visitors load. The default runs
   * `publicRead` for each subject, concurrently.
   */
  publicReadMany?:
    | ((refs: readonly SubjectRef[], context: SubjectContext) => readonly boolean[] | Promise<readonly boolean[]>)
    | undefined
}

/** Declares a subject type outside the app's options and keeps its callbacks typed. */
export function defineSubject(subject: SubjectDefinition): SubjectDefinition {
  return subject
}

/** Who can see the app's subjects. Actions, subscribers and server code use it to check access the same way. */
export interface Subjects {
  /** Whether the app or one of its features declares a subject type. */
  has(subjectType: string): boolean
  /** Whether only some people in its organization can see a subject. One of a type nobody declares counts as restricted. */
  isRestricted(ref: SubjectRef): Promise<boolean>
  /**
   * The organization that owns a subject, or `null`. Pass the actor a feature acts for: a subject type without
   * `getOrgId` throws when the actor belongs to an organization, rather than mixing organizations' data.
   */
  getOrgId(ref: SubjectRef, actor?: Actor | null): Promise<string | null>
  /** `getOrgId` for many subjects, in the same order, with one `getOrgIds` call per subject type. */
  getOrgIds(refs: readonly SubjectRef[], actor?: Actor | null): Promise<(string | null)[]>
  /**
   * Whether someone can see a subject. A signed-out visitor, `null`, sees only public subjects. With the request they
   * made, what's shared through it, such as with a link, counts too.
   */
  canView(actor: Actor | null, ref: SubjectRef, options?: ViewOptions): Promise<boolean>
  /**
   * `canView` for many checks, in the same order, with one `canViewMany` call per subject type, and one call of each
   * feature's grants for the checks the app's rules refuse, with every request among them.
   */
  canViewMany(checks: readonly SubjectCheck[]): Promise<boolean[]>
  /**
   * Who's visiting a subject, and what was shared with them on it. It says nothing about whether they can see it, which
   * `canView` answers. A feature asks it before letting anyone but a signed-in user write.
   */
  getVisitor(ref: SubjectRef, options: VisitorOptions): Promise<Visitor>
  /** `getVisitor` for many checks, in the same order, with one call of each feature's grants. */
  getVisitors(checks: readonly SubjectCheck[]): Promise<Visitor[]>
  /** Whether signed-out visitors can see a subject. */
  isPublic(ref: SubjectRef): Promise<boolean>
  /** `isPublic` for many subjects, in the same order, with one `publicReadMany` call per subject type. */
  isPublicMany(refs: readonly SubjectRef[]): Promise<boolean[]>
}

/** Whoever a share was made for last, if any of them was made for someone. */
const lastPerson = (shares: readonly Share[]) => shares.flatMap(({ person }) => person ?? []).at(-1)

/**
 * The shares for anyone, and those for whoever was named last. One browser can hold shares made for several people, such
 * as links opened from a shared inbox, and it acts as one of them at a time.
 */
function forOnePerson(shares: readonly Share[]): readonly Share[] {
  const latest = lastPerson(shares)
  return shares.filter(({ person }) => !person || person.id === latest?.id)
}

/** Who a visitor's writes belong to. Signing in wins, then the person a share names, then the guest their cookie names. */
async function authorOf(
  { actor, request, subjectType, subjectId }: SubjectCheck,
  shares: readonly Share[]
): Promise<Author | null> {
  if (actor) {
    return { type: "user", userId: actor.userId }
  }
  const person = lastPerson(shares)
  if (person) {
    return { type: "external", name: person.name, id: person.id }
  }
  if (shares.length === 0 || !request) {
    return null
  }
  const id = await guestId(request, { subjectType, subjectId })
  return id === null ? null : { type: "guest", name: "", id }
}

/** The app's subject types, from its options and its features, answering access checks. */
export function createSubjects(
  declared: ReadonlyMap<string, SubjectDefinition>,
  options: {
    db: DatabaseAdapter
    identity: Identity
    grants?: readonly FeatureGrants[] | undefined
    /** Reports a grant's error as its feature's, with the requests it was checking. It never throws. */
    reportError?: ((error: unknown, context: ErrorContext, requests: readonly Request[]) => void) | undefined
  }
): Subjects {
  const grants = options.grants ?? []
  const definitionOf = (subjectType: string): SubjectDefinition => {
    const definition = declared.get(subjectType)
    if (!definition) {
      throw new BetterAppsError("INVALID_INPUT", `There's no "${subjectType}" subject type.`)
    }
    return definition
  }

  /** `publicRead` for one subject, for subject types without `publicReadMany`. */
  const publicReadOne = async (ref: SubjectRef): Promise<boolean> => {
    const { publicRead } = definitionOf(ref.subjectType)
    if (typeof publicRead === "function") {
      return (await publicRead(ref, context)) === true
    }
    return publicRead === true
  }

  /** Runs a lookup once per subject type over that type's subjects, and puts the answers back in the callers' order. */
  const byType = async <Ref extends SubjectRef, Answer>(
    refs: readonly Ref[],
    fallback: Answer,
    lookup: (definition: SubjectDefinition, refs: Ref[]) => Promise<readonly Answer[]>
  ): Promise<Answer[]> => {
    const answers = refs.map(() => fallback)
    const groups = new Map<string, number[]>()
    for (const [index, ref] of refs.entries()) {
      groups.set(ref.subjectType, [...(groups.get(ref.subjectType) ?? []), index])
    }
    await Promise.all(
      [...groups].map(async ([subjectType, indexes]) => {
        const found = await lookup(
          definitionOf(subjectType),
          indexes.map((index) => refs[index] as Ref)
        )
        for (const [position, index] of indexes.entries()) {
          answers[index] = found[position] ?? fallback
        }
      })
    )
    return answers
  }

  const isPublicMany = async (refs: readonly SubjectRef[]): Promise<boolean[]> =>
    byType(refs, false, async (definition, group) => {
      if (group.length === 0) {
        return []
      }
      if (definition.publicReadMany) {
        return (await definition.publicReadMany(group, context)).map((allowed) => allowed === true)
      }
      return Promise.all(group.map(async (ref) => publicReadOne(ref)))
    })

  const viewersOf = async (definition: SubjectDefinition, pairs: readonly SubjectArgs[]) => {
    if (pairs.length === 0) {
      return []
    }
    if (definition.canViewMany) {
      return definition.canViewMany(pairs, context)
    }
    return Promise.all(pairs.map(async (pair) => definition.canView(pair, context)))
  }

  const byRules = async (checks: readonly SubjectCheck[]): Promise<boolean[]> =>
    byType(checks, false, async (definition, group) => {
      const signedIn = group.flatMap((check, index) => (check.actor ? [index] : []))
      const signedOut = group.flatMap((check, index) => (check.actor ? [] : [index]))
      const [viewers, visitors] = await Promise.all([
        viewersOf(
          definition,
          signedIn.map((index) => group[index] as SubjectArgs)
        ),
        isPublicMany(signedOut.map((index) => group[index] as SubjectRef))
      ])
      const allowed = group.map(() => false)
      for (const [position, index] of signedIn.entries()) {
        allowed[index] = viewers[position] === true
      }
      for (const [position, index] of signedOut.entries()) {
        allowed[index] = visitors[position] === true
      }
      return allowed
    })

  /**
   * What's shared through each check's request, in every feature's order, the latest last. Checks without a request have
   * nothing shared. Each feature is asked once, about each distinct subject, request and actor.
   */
  const sharesOf = async (checks: readonly SubjectCheck[]): Promise<Share[][]> => {
    const shares = checks.map((): Share[] => [])
    if (grants.length === 0) {
      return shares
    }
    const ids = new Map<object, number>()
    const idOf = (value: object | null): number | null => {
      if (value === null) {
        return null
      }
      const id = ids.get(value) ?? ids.size
      ids.set(value, id)
      return id
    }
    const asked = new Map<string, { check: GrantCheck; indexes: number[] }>()
    for (const [index, { subjectType, subjectId, actor, request }] of checks.entries()) {
      if (!request) {
        continue
      }
      const key = JSON.stringify([idOf(request), idOf(actor), subjectType, subjectId])
      const found = asked.get(key) ?? { check: { subjectType, subjectId, actor, request }, indexes: [] }
      found.indexes.push(index)
      asked.set(key, found)
    }
    if (asked.size === 0) {
      return shares
    }
    const askedChecks = [...asked.values()].map(({ check }) => check)
    const requests = [...new Set(askedChecks.map(({ request }) => request))]
    const answers = await Promise.all(
      grants.map(async ({ feature, grants: granted }) => {
        const reportError = (error: unknown) => options.reportError?.(error, { feature }, requests)
        try {
          const lists = await granted.getShares(askedChecks, { reportError }, context)
          // A share is what lets someone in, so an answer that isn't a list of them shares nothing.
          return askedChecks.map((_, position) => (Array.isArray(lists[position]) ? lists[position] : []))
        } catch (error) {
          // A feature that fails shares nothing, rather than failing the check and other features' shares with it.
          reportError(error)
          return []
        }
      })
    )
    for (const [position, { indexes }] of [...asked.values()].entries()) {
      const found = answers.flatMap((answer) => answer[position] ?? [])
      for (const index of indexes) {
        shares[index] = found
      }
    }
    return shares
  }

  /** Widens the app's answers with what's shared, asking only about the checks the app's rules refuse. */
  const canViewMany = async (checks: readonly SubjectCheck[]): Promise<boolean[]> => {
    const allowed = await byRules(checks)
    const refused = [...allowed.keys()].filter((index) => !allowed[index])
    const shares = await sharesOf(refused.map((index) => checks[index] as SubjectCheck))
    for (const [position, index] of refused.entries()) {
      allowed[index] = (shares[position] ?? []).length > 0
    }
    return allowed
  }

  const getVisitors = async (checks: readonly SubjectCheck[]): Promise<Visitor[]> => {
    for (const { subjectType } of checks) {
      definitionOf(subjectType)
    }
    const found = await sharesOf(checks)
    return Promise.all(
      checks.map(async (check, index) => {
        const shares = forOnePerson(found[index] ?? [])
        return { shares, author: await authorOf(check, shares) }
      })
    )
  }

  const subjects: Subjects = {
    has: (subjectType) => declared.has(subjectType),
    async isRestricted(ref) {
      const definition = declared.get(ref.subjectType)
      if (!definition) {
        return true
      }
      return definition.isRestricted ? (await definition.isRestricted(ref, context)) !== false : false
    },
    async getOrgId(ref, actor) {
      const [orgId] = await subjects.getOrgIds([ref], actor)
      return orgId ?? null
    },
    getOrgIds: async (refs, actor) =>
      byType<SubjectRef, string | null>(refs, null, async (definition, group) => {
        if (definition.getOrgIds) {
          return definition.getOrgIds(group, context)
        }
        const { getOrgId } = definition
        if (!getOrgId) {
          if (actor && actor.orgId !== null) {
            throw new Error(
              `The "${(group[0] as SubjectRef).subjectType}" subject type needs getOrgId, because the identity adapter reports organizations.`
            )
          }
          return []
        }
        return Promise.all(group.map(async (ref) => (await getOrgId(ref, context)) ?? null))
      }),
    async canView(actor, ref, { request } = {}) {
      const [allowed] = await canViewMany([{ ...ref, actor, request }])
      return allowed === true
    },
    canViewMany,
    async getVisitor(ref, { actor, request }) {
      const [visitor] = await getVisitors([{ ...ref, actor, request }])
      return visitor ?? { shares: [], author: null }
    },
    getVisitors,
    // The same rules as lists, so a subject type with only `publicReadMany` answers alike either way.
    async isPublic(ref) {
      const [allowed] = await isPublicMany([ref])
      return allowed === true
    },
    isPublicMany
  }
  const context: SubjectContext = { db: options.db, identity: options.identity, subjects }
  return subjects
}
