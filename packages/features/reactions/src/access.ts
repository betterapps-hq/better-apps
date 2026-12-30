import { isInOwningOrg, type ActionContext, type Actor, type SubjectRef, type Subjects } from "better-apps"
import { ReactionsError } from "./errors.js"
import type { reactionEvents } from "./events.js"
import type { ReactionRules } from "./options.js"

/**
 * What the actions receive. A `trusted` call's reads and removals skip access checks, but it can't react, since a
 * reaction is always someone's.
 */
export type Context = ActionContext<unknown, typeof reactionEvents>

/** The organization that owns a subject, or `""` when the app has none. */
export async function orgOf(subjects: Subjects, ref: SubjectRef, actor: Actor | null): Promise<string> {
  return (await subjects.getOrgId(ref, actor)) ?? ""
}

/** The organizations that own many subjects, in order, with one lookup per subject type. */
export async function orgsOf(subjects: Subjects, refs: readonly SubjectRef[], actor: Actor | null): Promise<string[]> {
  return (await subjects.getOrgIds(refs, actor)).map((orgId) => orgId ?? "")
}

/** Options for read checks. */
export interface ReadOptions {
  /** The caller's request, so a grant it carries, such as a share link, counts. Reads pass it; writes never do. */
  request?: Request | null | undefined
}

/**
 * Which subjects a caller can see the reactions of: trusted server code sees all, a signed-out visitor sees public
 * ones, and anyone else what `canView` allows, each checked in one call per subject type. With the request, grants it
 * carries count too.
 */
export async function viewable(
  context: Context,
  refs: readonly SubjectRef[],
  { request }: ReadOptions = {}
): Promise<boolean[]> {
  if (context.trusted) {
    return refs.map(() => true)
  }
  const { actor, subjects } = context
  if (request) {
    return subjects.canViewMany(refs.map((ref) => ({ actor, ...ref, request })))
  }
  if (!actor) {
    return subjects.isPublicMany(refs)
  }
  return subjects.canViewMany(refs.map((ref) => ({ actor, ...ref })))
}

/** Refuses a read of a subject the caller can't see: `UNAUTHENTICATED` when signing in might help, else `NOT_FOUND`. */
export async function requireView(context: Context, ref: SubjectRef, options: ReadOptions = {}): Promise<void> {
  const [allowed] = await viewable(context, [ref], options)
  if (allowed) {
    return
  }
  if (!context.actor && !context.trusted) {
    throw new ReactionsError("UNAUTHENTICATED", "Sign in to see these reactions.")
  }
  throw new ReactionsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
}

/** The signed-in user who can see a subject, such as to take back their own reaction, or the error that says why not. */
export async function requireViewer(context: Context, ref: SubjectRef): Promise<Actor> {
  const { actor, subjects } = context
  if (!actor) {
    throw new ReactionsError("UNAUTHENTICATED", "Sign in to react.")
  }
  if (!(await subjects.canView(actor, ref))) {
    throw new ReactionsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
  }
  return actor
}

/** The signed-in user who may react to a subject, or the error that says why they can't. */
export async function requireReactor(rules: ReactionRules, context: Context, ref: SubjectRef): Promise<Actor> {
  const actor = await requireViewer(context, ref)
  if (rules.canReact && !(await rules.canReact({ actor, ...ref }))) {
    throw new ReactionsError("FORBIDDEN", "You can't react to this.")
  }
  return actor
}

/**
 * Whether someone who can see a subject moderates its reactions. `canModerate` often asks only for a role, which people
 * have in their own organization, so nobody moderates another one's. Pass the subject's `orgId` when it's known.
 */
export async function moderates(
  rules: ReactionRules,
  subjects: Subjects,
  actor: Actor,
  ref: SubjectRef,
  orgId?: string
): Promise<boolean> {
  return (
    rules.canModerate !== undefined &&
    (await rules.canModerate({ actor, ...ref })) &&
    isInOwningOrg(actor, orgId ?? (await orgOf(subjects, ref, actor)))
  )
}

/**
 * Whether the caller is trusted server code, or a signed-in user who can see the subject by the app's rules and
 * moderates it. A grant the request carries, such as a share link, never makes anyone a moderator.
 */
export async function isModerator(rules: ReactionRules, context: Context, ref: SubjectRef): Promise<boolean> {
  if (context.trusted) {
    return true
  }
  const { actor, subjects } = context
  if (!actor || !rules.canModerate) {
    return false
  }
  return (await subjects.canView(actor, ref)) && (await moderates(rules, subjects, actor, ref))
}

/** Allows trusted server code, and signed-in users who can see the subject and moderate its reactions. */
export async function requireModerator(rules: ReactionRules, context: Context, ref: SubjectRef): Promise<void> {
  if (context.trusted) {
    return
  }
  const { actor, subjects } = context
  if (!actor) {
    throw new ReactionsError("UNAUTHENTICATED", "Sign in to remove reactions.")
  }
  if (!(await subjects.canView(actor, ref))) {
    throw new ReactionsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
  }
  if (!(await moderates(rules, subjects, actor, ref))) {
    throw new ReactionsError("FORBIDDEN", "You can't remove other people's reactions here.")
  }
}
