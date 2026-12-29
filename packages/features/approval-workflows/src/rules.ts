import { BetterAppsError, type Actor, type StandardSchemaV1, type SubjectRef, type Subjects } from "better-apps"
import { runInfo, stepInfo } from "./appCode.js"
import { rulesFor, type Config } from "./config.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { definitionAt, type Context, type LoadedRun } from "./loadRun.js"
import type { HookArgs } from "./options.js"
import type { RunRow, StepRow } from "./schema.js"
import { notFound } from "./updateRun.js"

/** Whether someone manages an organization's runs. An actor only ever manages the organization they're acting in. */
export async function canManage(config: Config, actor: Actor | null, orgId: string): Promise<boolean> {
  const { canManage: check } = config.options
  return (
    actor !== null &&
    check !== undefined &&
    (actor.orgId ?? "") === orgId &&
    (await check({ actor, orgId: orgId || null })) === true
  )
}

/** Refuses anyone but the admins of a run's organization and the app's server. */
export async function requireManager(
  config: Config,
  context: Context,
  run: RunRow,
  what: "run" | "step" = "run"
): Promise<void> {
  const { actor, request, subjects, trusted } = context
  if (trusted || (await canManage(config, actor, run.orgId))) {
    return
  }
  if (!actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to do this.")
  }
  const { subjectType, subjectId } = run
  throw (await subjects.canView(actor, { subjectType, subjectId }, { request }))
    ? new WorkflowsError("FORBIDDEN", "Only an admin can do this.")
    : notFound(what)
}

/** Refuses a caller who names an organization, which only the app's server can. Theirs is the one they're acting in. */
export function refuseOrgId({ trusted }: Pick<Context, "trusted">, orgId: string | null | undefined): void {
  if (!trusted && orgId !== undefined) {
    refuseInput("Leave out `orgId`. It's always your own organization.")
  }
}

/**
 * The organization an admin's call is about, which is the one they're acting in. Server code names it, with `null` for
 * an app that has none.
 */
export async function requireOrgManager(
  config: Config,
  context: Pick<Context, "actor" | "trusted">,
  orgId: string | null | undefined
): Promise<string> {
  const { actor, trusted } = context
  if (trusted) {
    return orgId === undefined ? refuseInput("Name the organization, as the `orgId`.") : (orgId ?? "")
  }
  if (!actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to do this.")
  }
  refuseOrgId(context, orgId)
  const own = actor.orgId ?? ""
  if (!(await canManage(config, actor, own))) {
    throw new WorkflowsError("FORBIDDEN", "Only an admin can do this.")
  }
  return own
}

/**
 * Whether the app's own rules let people see everything about these runs, in the same order. A public record doesn't make
 * its approvals public, so those are for its organization.
 */
export async function canSeeData(
  subjects: Subjects,
  checks: readonly { actor: Actor | null; run: Pick<RunRow, "subjectType" | "subjectId" | "orgId"> }[]
): Promise<boolean[]> {
  const refs = checks.map(({ run: { subjectType, subjectId } }) => ({ subjectType, subjectId }))
  const [viewable, isPublic] = await Promise.all([
    subjects.canViewMany(refs.map((ref, index) => ({ ...ref, actor: checks[index]?.actor ?? null }))),
    subjects.isPublicMany(refs)
  ])
  return checks.map(
    ({ actor, run }, index) =>
      actor !== null &&
      viewable[index] === true &&
      (isPublic[index] !== true || (run.orgId !== "" && actor.orgId === run.orgId))
  )
}

type StartRef = SubjectRef & { spot: string; flow: string }

/** What there is to approve now, as the app says, or `null` when it has no version. `undefined` when it doesn't say. */
export async function versionNow(
  config: Config,
  { subjectType, subjectId, spot = "", flow }: SubjectRef & { spot?: string | undefined; flow: string }
): Promise<string | null | undefined> {
  return rulesFor(config, subjectType).getVersion?.({ subjectType, subjectId, spot: spot || null, flow })
}

/** Whether the caller can start a run here, by the app's rules. What a share lets someone see doesn't count. */
export async function canStart(config: Config, context: Context, { spot, flow, ...ref }: StartRef): Promise<boolean> {
  const { actor, subjects, trusted } = context
  if (trusted) {
    return true
  }
  const check = rulesFor(config, ref.subjectType).canStart
  return (
    actor !== null &&
    check !== undefined &&
    (await subjects.canView(actor, ref)) &&
    (await check({ actor, ...ref, spot: spot || null, flow })) === true
  )
}

/** Refuses someone who can't start a run, and says why. */
export async function requireStarter(config: Config, context: Context, ref: StartRef): Promise<void> {
  if (await canStart(config, context, ref)) {
    return
  }
  if (!context.actor) {
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to start this.")
  }
  const { subjectType, subjectId } = ref
  throw (await context.subjects.canView(context.actor, { subjectType, subjectId }))
    ? new WorkflowsError("FORBIDDEN", "You can't start this.")
    : new WorkflowsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
}

/** Refuses someone who can't see a record, whether by the app's rules or by what was shared with them. */
export async function requireViewer(context: Context, ref: SubjectRef): Promise<void> {
  const { actor, request, subjects, trusted } = context
  if (trusted || (await subjects.canView(actor, ref, { request }))) {
    return
  }
  throw actor
    ? new WorkflowsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
    : new WorkflowsError("UNAUTHENTICATED", "Sign in to see this.")
}

/** Refuses a run the caller can't see, without saying whether it exists. Signing in could help whoever isn't. */
export function unseen({ actor, trusted }: Context): never {
  throw actor || trusted
    ? new WorkflowsError("NOT_FOUND", "That run doesn't exist, or you can't see it.")
    : new WorkflowsError("UNAUTHENTICATED", "Sign in to see this.")
}

/**
 * Runs a before hook, then checks what it returns. A `BetterAppsError`, such as a `WorkflowsError`, keeps its code; any
 * other error becomes `REJECTED_BY_HOOK`.
 */
export async function runHook<Input>(
  hook: ((args: HookArgs<Input>) => Input | Promise<Input>) | undefined,
  args: Pick<HookArgs<Input>, "input" | "author"> & {
    context: Pick<Context, "actor" | "request">
    loaded?: LoadedRun
    step?: StepRow
  },
  schema: StandardSchemaV1<unknown, Input>
): Promise<Input> {
  const { input, author, context, loaded, step } = args
  if (!hook) {
    return input
  }
  let changed: Input
  try {
    changed = await hook({
      input,
      run: loaded ? runInfo(loaded.run) : null,
      step: loaded && step ? stepInfo(step, definitionAt(loaded.plan, step)) : null,
      actor: context.actor,
      author,
      request: context.request
    })
  } catch (error) {
    if (error instanceof BetterAppsError) {
      throw error
    }
    throw new WorkflowsError("REJECTED_BY_HOOK", "This was refused.", { cause: error })
  }
  const result = await schema["~standard"].validate(changed)
  if (result.issues) {
    throw new WorkflowsError("INVALID_INPUT", "The input a hook returned isn't valid.", { issues: result.issues })
  }
  return result.value
}
