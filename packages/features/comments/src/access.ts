import {
  isInOwningOrg,
  type ActionContext,
  type Actor,
  type Author,
  type Share,
  type SubjectArgs,
  type SubjectCheck,
  type SubjectRef,
  type Subjects
} from "better-apps"
import { CommentsError } from "./errors.js"
import type { CommentRules } from "./options.js"
import type { CommentThread } from "./schema.js"

/** What a caller may do with a subject's threads in one visibility. */
export interface Access {
  view: boolean
  comment: boolean
  moderate: boolean
  /** Whether the caller is signed out and the subject isn't public, so signing in might help. */
  signInMayHelp: boolean
  /**
   * Whether the caller sees threads as the public does: names in place of user ids, and no metadata. It's so for anyone
   * signed out, and for anyone only a share lets in, signed in or not.
   */
  asPublic: boolean
  /** Who the caller's comments belong to, or `null` for someone unknown. */
  author: Author | null
}

/** Who a call acts as, which its context says. Access checks pass for a trusted call. */
export type Caller = Pick<ActionContext<unknown>, "actor" | "author" | "request" | "trusted">

/** Access that allows nothing. */
export const nothing: Access = {
  view: false,
  comment: false,
  moderate: false,
  signInMayHelp: false,
  asPublic: true,
  author: null
}

/** The comment rules registered for a subject type, or `INVALID_INPUT`. */
export function subjectOf(rules: Readonly<Record<string, CommentRules>>, subjectType: string): CommentRules {
  if (!Object.hasOwn(rules, subjectType)) {
    throw new CommentsError("INVALID_INPUT", `Comments aren't set up for the "${subjectType}" subject type.`)
  }
  return rules[subjectType] as CommentRules
}

/** The organization that owns a subject, or `""` when the app has none. */
export async function orgOf(subjects: Subjects, caller: Caller, ref: SubjectRef): Promise<string> {
  return (await subjects.getOrgId(ref, caller.actor)) ?? ""
}

/** Whether a visibility is `default` or one the subject type declares. */
export function isDeclaredVisibility(rules: CommentRules, visibility: string): boolean {
  return visibility === "default" || (rules.visibility !== undefined && Object.hasOwn(rules.visibility, visibility))
}

/**
 * Whether someone who can see a subject sees more of it than the public does. An extra visibility often asks only for a
 * role, which people have in their own organization, so on a public subject it opens nothing to anyone else's.
 */
async function isInsider(
  subjects: Pick<Subjects, "isPublic">,
  { actor, subjectType, subjectId }: SubjectArgs,
  orgId: string | null
): Promise<boolean> {
  return isInOwningOrg(actor, orgId) || !(await subjects.isPublic({ subjectType, subjectId }))
}

/** The visibilities an actor can see on a subject in an organization, `default` first. */
export async function visibleTo(
  rules: CommentRules,
  subjects: Subjects,
  args: SubjectArgs,
  orgId: string
): Promise<string[]> {
  const declared = Object.entries(rules.visibility ?? {})
  const passed = await Promise.all(declared.map(async ([, check]) => check(args)))
  const names = declared.flatMap(([name], index) => (passed[index] ? [name] : []))
  return names.length > 0 && (await isInsider(subjects, args, orgId)) ? ["default", ...names] : ["default"]
}

/**
 * Whether only some people in its organization see a thread: it's for some of them, such as staff, or the app says so of
 * its record.
 */
export async function isThreadRestricted(
  { visibility, subjectType, subjectId }: Pick<CommentThread, "visibility" | "subjectType" | "subjectId">,
  subjects: Pick<Subjects, "isRestricted">
): Promise<boolean> {
  return visibility !== "default" || subjects.isRestricted({ subjectType, subjectId })
}

/**
 * What a caller may do with the threads of a subject in one visibility, and who their comments belong to. The app's
 * rules for its users come first. Where they don't already allow everything, whatever was shared through the request,
 * such as a link its sender opened, lets them read the subject's default threads, and comment on them when the app's
 * `canCommentWhenShared` says so. A share never lets anyone moderate.
 */
export async function accessTo(
  rules: CommentRules,
  subjects: Subjects,
  caller: Caller,
  ref: SubjectRef,
  visibility: string
): Promise<Access> {
  const { actor, author, request } = caller
  const access = { ...(await accessByRules(rules, subjects, caller, ref, visibility)), author }
  const { canCommentWhenShared } = rules
  const isSettled = access.view && !access.asPublic && (access.comment || !canCommentWhenShared)
  if (isSettled || !request || visibility !== "default") {
    return access
  }
  const visitor = await subjects.getVisitor(ref, { actor, request })
  if (visitor.shares.length === 0) {
    return access
  }
  const answers = canCommentWhenShared
    ? await Promise.all(visitor.shares.map(async (share) => canCommentWhenShared({ share, actor, ...ref })))
    : []
  return {
    ...access,
    view: true,
    comment: access.comment || answers.includes(true),
    author: author ?? visitor.author
  }
}

async function accessByRules(
  rules: CommentRules,
  subjects: Subjects,
  caller: Caller,
  ref: SubjectRef,
  visibility: string
): Promise<Access> {
  if (caller.trusted) {
    return { ...nothing, view: true, comment: true, moderate: true, asPublic: false }
  }
  const { actor } = caller
  if (!actor) {
    const isPublic = await subjects.isPublic(ref)
    return { ...nothing, view: isPublic && visibility === "default", signInMayHelp: !isPublic }
  }
  const args = { actor, ...ref }
  const check = visibility === "default" ? undefined : rules.visibility?.[visibility]
  const [view, visible] = await Promise.all([
    subjects.canView(actor, ref),
    check ? check(args) : visibility === "default"
  ])
  if (!view || !visible) {
    return nothing
  }
  if (check && !(await isInsider(subjects, args, await subjects.getOrgId(ref, actor)))) {
    return nothing
  }
  const [comment, moderate] = await Promise.all([rules.canComment(args), moderates(rules, subjects, args)])
  return { ...nothing, view: true, comment, moderate, asPublic: false }
}

/**
 * Whether someone who can see a subject moderates its threads. `canModerate` often asks only for a role, which people
 * have in their own organization, so nobody moderates another one's.
 */
async function moderates({ canModerate }: CommentRules, subjects: Subjects, args: SubjectArgs): Promise<boolean> {
  const { actor, ...ref } = args
  if (canModerate === undefined || !(await canModerate(args))) {
    return false
  }
  return isInOwningOrg(actor, await subjects.getOrgId(ref, actor))
}

/** The error for something that isn't there. It's the same for what's there and can't be seen. */
export const missing = (what: "thread" | "comment") =>
  new CommentsError("NOT_FOUND", `That ${what} doesn't exist, or you can't see it.`)

/** Refuses a read the caller can't make: `UNAUTHENTICATED` when signing in might help, else `NOT_FOUND`. */
export function requireView(access: Access, what: "thread" | "comment" = "thread"): void {
  if (!access.view) {
    throw access.signInMayHelp ? new CommentsError("UNAUTHENTICATED", "Sign in to see these comments.") : missing(what)
  }
}

/** How someone who can see a thread sees it, and which comments in it are theirs. */
export type ThreadView = Pick<Access, "asPublic" | "author">

/** What decides who can see a thread. */
type ThreadPlace = Pick<CommentThread, "orgId" | "subjectType" | "subjectId" | "visibility">

/**
 * The one rule for whether people can see threads: a thread's organization must be its subject's current one, the
 * viewer must be able to see the subject, and must pass the thread's visibility check. Reads, mentions, notifications
 * and live updates all use it. Each subject's `canViewMany` runs once.
 */
export async function canViewThreads(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  pairs: readonly { actor: Actor | null; thread: ThreadPlace }[]
): Promise<boolean[]> {
  return viewThreadsByRules(rules, subjects, pairs, await inPlace(rules, subjects, pairs))
}

/**
 * How each viewer sees a thread, or `null` when they can't, by the rule `canViewThreads` applies. A pair with the
 * viewer's request may also see a default thread through what's shared with it, such as a link to its subject. That's
 * asked once, for the threads the app's rules refuse and for signed-out viewers, whose own comments it tells apart.
 */
export async function viewThreads(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  pairs: readonly { actor: Actor | null; thread: ThreadPlace; request?: Request | null | undefined }[]
): Promise<(ThreadView | null)[]> {
  const placed = await inPlace(rules, subjects, pairs)
  const allowed = await viewThreadsByRules(rules, subjects, pairs, placed)
  const asked = pairs.flatMap(({ actor, thread, request }, index) =>
    (!allowed[index] || actor === null) && request && placed[index] && thread.visibility === "default" ? [index] : []
  )
  const visitors = await subjects.getVisitors(
    asked.map((index) => {
      const { actor, thread, request } = pairs[index] as (typeof pairs)[number]
      return { actor, subjectType: thread.subjectType, subjectId: thread.subjectId, request }
    })
  )
  const visitorOf = new Map(asked.map((index, position) => [index, visitors[position]]))
  return pairs.map(({ actor }, index) => {
    const visitor = visitorOf.get(index)
    if (!allowed[index] && (visitor?.shares ?? []).length === 0) {
      return null
    }
    return {
      asPublic: !allowed[index] || actor === null,
      author: actor ? { type: "user", userId: actor.userId } : (visitor?.author ?? null)
    }
  })
}

/**
 * What's shared of each thread through a request: whatever is shared of its subject, for a default thread in its
 * subject's current organization, and nothing for any other.
 */
export async function sharesOfThreads(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  pairs: readonly { actor: Actor | null; thread: ThreadPlace; request: Request }[]
): Promise<(readonly Share[])[]> {
  const shares = pairs.map((): readonly Share[] => [])
  const placed = await inPlace(
    rules,
    subjects,
    // Without the actor, since a subject type that can't say whose its records are would fail the lookup for a member.
    pairs.map(({ thread }) => ({ actor: null, thread }))
  )
  const candidates = [...pairs.entries()].filter(
    ([index, { thread }]) => placed[index] && thread.visibility === "default"
  )
  const visitors = await subjects.getVisitors(
    candidates.map(([, { actor, thread, request }]) => ({
      actor,
      subjectType: thread.subjectType,
      subjectId: thread.subjectId,
      request
    }))
  )
  for (const [position, [index]] of candidates.entries()) {
    shares[index] = visitors[position]?.shares ?? []
  }
  return shares
}

/**
 * Whether each thread is on a subject type comments are set up for, and in its subject's current organization, with
 * one organization lookup per subject type for the threads' distinct subjects.
 */
async function inPlace(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  pairs: readonly { actor: Actor | null; thread: ThreadPlace }[]
): Promise<boolean[]> {
  // Threads on a subject type comments are no longer set up for can't be seen.
  const known = pairs.map(({ thread }) => Object.hasOwn(rules, thread.subjectType) && subjects.has(thread.subjectType))
  const keyOf = ({ subjectType, subjectId }: SubjectRef) => JSON.stringify([subjectType, subjectId])
  const refs = new Map<string, SubjectRef>()
  for (const [index, { thread }] of pairs.entries()) {
    if (known[index]) {
      refs.set(keyOf(thread), { subjectType: thread.subjectType, subjectId: thread.subjectId })
    }
  }
  const signedIn = pairs.find(({ actor }) => actor !== null)?.actor ?? null
  const found = await subjects.getOrgIds([...refs.values()], signedIn)
  const orgs = new Map([...refs.keys()].map((key, index) => [key, found[index] ?? ""]))
  return pairs.map(({ thread }, index) => known[index] === true && orgs.get(keyOf(thread)) === thread.orgId)
}

/**
 * `canViewMany` for checks that may repeat, such as one per comment on the same record, asking about each distinct
 * actor and subject once.
 */
async function canViewDistinct(subjects: Subjects, checks: readonly SubjectCheck[]): Promise<boolean[]> {
  if (checks.length === 0) {
    return []
  }
  const ids = new Map<Actor, number>()
  const idOf = (actor: Actor | null) => {
    if (!actor) {
      return null
    }
    if (!ids.has(actor)) {
      ids.set(actor, ids.size)
    }
    return ids.get(actor) ?? null
  }
  const distinct = new Map<string, SubjectCheck>()
  const keys = checks.map((check) => {
    const key = JSON.stringify([idOf(check.actor), check.subjectType, check.subjectId])
    distinct.set(key, check)
    return key
  })
  const answers = await subjects.canViewMany([...distinct.values()])
  const byKey = new Map([...distinct.keys()].map((key, index) => [key, answers[index] === true]))
  return keys.map((key) => byKey.get(key) === true)
}

async function viewThreadsByRules(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  pairs: readonly { actor: Actor | null; thread: ThreadPlace }[],
  placed: readonly boolean[]
): Promise<boolean[]> {
  const candidates = pairs.flatMap((_, index) => (placed[index] ? [index] : []))
  const viewers = await canViewDistinct(
    subjects,
    candidates.map((index) => {
      const { actor, thread } = pairs[index] as (typeof pairs)[number]
      return { actor, subjectType: thread.subjectType, subjectId: thread.subjectId }
    })
  )
  const allowed = pairs.map(() => false)
  await Promise.all(
    candidates.map(async (index, position) => {
      const { actor, thread } = pairs[index] as (typeof pairs)[number]
      if (!viewers[position]) {
        return
      }
      if (thread.visibility === "default") {
        allowed[index] = true
        return
      }
      const declared = rules[thread.subjectType]?.visibility ?? {}
      const check = Object.hasOwn(declared, thread.visibility) ? declared[thread.visibility] : undefined
      if (actor === null || check === undefined) {
        return
      }
      const args = { actor, subjectType: thread.subjectType, subjectId: thread.subjectId }
      allowed[index] = (await check(args)) && (await isInsider(subjects, args, thread.orgId))
    })
  )
  return allowed
}

/** Whether someone can see a thread, by the rule `canViewThreads` applies. */
export async function canViewThread(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  actor: Actor | null,
  thread: ThreadPlace
): Promise<boolean> {
  const [allowed] = await canViewThreads(rules, subjects, [{ actor, thread }])
  return allowed === true
}

/**
 * Which of several actors may be mentioned in a thread: `canMention` when the subject type has it, else whether they
 * can view the thread, checked with one `canViewMany` call.
 */
export async function mentionable(
  rules: Readonly<Record<string, CommentRules>>,
  subjects: Subjects,
  actors: readonly Actor[],
  thread: CommentThread
): Promise<Actor[]> {
  const { canMention } = subjectOf(rules, thread.subjectType)
  if (canMention) {
    const allowed = await Promise.all(actors.map(async (actor) => canMention({ actor, thread })))
    return actors.filter((_, index) => allowed[index])
  }
  const allowed = await canViewThreads(
    rules,
    subjects,
    actors.map((actor) => ({ actor, thread }))
  )
  return actors.filter((_, index) => allowed[index])
}
