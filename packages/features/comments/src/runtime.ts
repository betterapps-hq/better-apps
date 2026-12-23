import type { AnchorKind } from "@better-apps/anchors"
import type { MentionScope } from "@better-apps/mentions"
import {
  BetterAppsError,
  type ActionContext,
  type FieldAttribute,
  type IdentityUser,
  type StandardSchemaV1
} from "better-apps"
import { accessTo, mentionable, nothing, orgOf, subjectOf, type Access } from "./access.js"
import { CommentsError } from "./errors.js"
import type { BodyFormat } from "./formats.js"
import type { BeforeHooks, CommentRules, HookArgs } from "./options.js"
import { threadModel, type CommentThread } from "./schema.js"

/** The options, resolved once when the feature is created. */
export interface Config {
  subjects: Readonly<Record<string, CommentRules>>
  anchors: ReadonlyMap<string, AnchorKind>
  formats: ReadonlyMap<string, BodyFormat>
  hooks: BeforeHooks
  threadFields: Readonly<Record<string, FieldAttribute>>
  commentFields: Readonly<Record<string, FieldAttribute>>
}

export type Context = ActionContext<unknown>

/** A thread by id, or `NOT_FOUND`. */
export async function loadThread(context: Context, threadId: string): Promise<CommentThread> {
  const thread = await context.db.findOne<CommentThread>({
    model: threadModel,
    where: [{ field: "id", value: threadId }]
  })
  if (!thread) {
    throw new CommentsError("NOT_FOUND", "That thread doesn't exist, or you can't see it.")
  }
  return thread
}

/** What the caller may do with a thread. A thread outside its subject's current organization can't be seen. */
export async function threadAccess(config: Config, context: Context, thread: CommentThread) {
  const rules = subjectOf(config.subjects, thread.subjectType)
  const ref = { subjectType: thread.subjectType, subjectId: thread.subjectId }
  let access: Access = nothing
  if (context.trusted || (await orgOf(context.subjects, context, ref)) === thread.orgId) {
    access = await accessTo(rules, context.subjects, context, ref, thread.visibility)
  }
  return { rules, access }
}

/** Refuses an action the caller can view but can't take. */
export function forbid(allowed: boolean, message: string): void {
  if (!allowed) {
    throw new CommentsError("FORBIDDEN", message)
  }
}

/**
 * Runs a before hook and checks what it returns with the action's schema. A `BetterAppsError`, such as a
 * `CommentsError`, keeps its code; any other error becomes `REJECTED_BY_HOOK`.
 */
export async function runHook<Input>(
  hook: ((args: HookArgs<Input>) => Input | Promise<Input>) | undefined,
  args: HookArgs<Input>,
  schema: StandardSchemaV1
): Promise<Input> {
  if (!hook) {
    return args.input
  }
  let changed: Input
  try {
    changed = await hook(args)
  } catch (error) {
    if (error instanceof BetterAppsError) {
      throw error
    }
    throw new CommentsError("REJECTED_BY_HOOK", "The change was refused.", { cause: error })
  }
  const result = await schema["~standard"].validate(changed)
  if (result.issues) {
    throw new CommentsError("INVALID_INPUT", "The input a hook returned isn't valid.", { issues: result.issues })
  }
  return result.value as Input
}

/** A write's input as its hook gets it: without the author its page showed, which is checked first. */
export function inputOf<Input>(context: Context): Input {
  return Object.fromEntries(Object.entries(context.input as object).filter(([name]) => name !== "author")) as Input
}

/** Splits ids into lists of at most 90, under D1's limit of 100 bound parameters. */
export function chunks<Item>(items: readonly Item[], size = 90): Item[][] {
  const lists: Item[][] = []
  for (let start = 0; start < items.length; start += size) {
    lists.push(items.slice(start, start + size))
  }
  return lists
}

/** Looks up users' names and avatars, keyed by id. Users the identity adapter can't find are left out. */
export async function lookupUsers(context: Context, ids: Iterable<string>): Promise<Record<string, IdentityUser>> {
  const unique = [...new Set(ids)].filter((id) => id !== "")
  const { getUsers } = context.identity
  if (!getUsers || unique.length === 0) {
    return {}
  }
  const found = await Promise.all(chunks(unique).map(async (list) => getUsers.call(context.identity, list)))
  return Object.fromEntries(found.flat().map((user) => [user.id, user]))
}

/** Where a thread's mentions are checked: its organization, and who may be mentioned there. */
export function mentionScope(config: Config, context: Context, thread: CommentThread): MentionScope {
  return {
    identity: context.identity,
    orgId: thread.orgId === "" ? null : thread.orgId,
    allowed: async (actors) => mentionable(config.subjects, context.subjects, actors, thread)
  }
}
