import type { Actor, Author, Share, SubjectRef } from "better-apps"
import { runInfo, stepInfo } from "./appCode.js"
import type { Config } from "./config.js"
import { isLeftOut } from "./countStep.js"
import { WorkflowsError, refuseInput } from "./errors.js"
import { keyOf } from "./flow.js"
import { hashOf } from "./ids.js"
import { askedAt, definitionAt, type Context, type LoadedRun } from "./loadRun.js"
import {
  addressesAmong,
  isSamePerson,
  isSomeone,
  nobody,
  partyOf,
  readAddresses,
  starterOf,
  type Party
} from "./people.js"
import type { AssignmentRow, StepRow } from "./schema.js"
import { partyOfAuthor } from "./updateRun.js"

/** Who a page would say it's responding as, as its read's `viewer.author` had it. */
export type ShownAuthor =
  | {
      /** `user`: a signed-in user. */
      type: "user"
      /** Their id. */
      userId: string
    }
  | {
      /** `external`: someone without an account whom a link was made for. */
      type: "external"
      /** What the app calls them. */
      name: string
      /** Tells them apart from others on the same record. It never shows the address the app knows them by. */
      id: string
    }

/** Who makes a call about one record: a user, someone a link was made for, or whoever server code names. */
export type Caller = {
  party: Party
  author: Author | null
  actor: Actor | null
  /** The shares made for them, for someone only a share let in. `null` for everyone else. */
  shares: readonly Share[] | null
}

/** The email address a user's provider has verified, which they can respond for. */
async function withAddress(context: Context, party: Party): Promise<Party> {
  if (party.userId === null) {
    return party
  }
  const addresses = await readAddresses(context.identity, [party.userId])
  return { ...party, email: addresses.get(party.userId) ?? null }
}

/** Who makes a call about each of these records, in the same order. */
export async function identifyCallers(context: Context, refs: readonly SubjectRef[]): Promise<Caller[]> {
  const { actor, author, request, subjects, trusted } = context
  if (trusted || actor) {
    // An app's own job, which is a `system` author, is nobody a step could ask.
    const isPerson = author?.type === "user" || author?.type === "external"
    const party = isPerson ? await withAddress(context, partyOfAuthor(author)) : nobody
    return refs.map(() => ({ party, author, actor, shares: null }))
  }
  if (!request) {
    return refs.map(() => ({ party: nobody, author: null, actor: null, shares: null }))
  }
  const visitors = await subjects.getVisitors(refs.map((ref) => ({ ...ref, actor: null, request })))
  return visitors.map((visitor) => {
    const shares = visitor.shares.filter(({ person }) => person !== null)
    const person = shares.at(-1)?.person
    // A guest a plain link let in could be anyone, so only someone a link names can respond.
    if (!person || visitor.author?.type !== "external") {
      return { party: nobody, author: null, actor: null, shares: null }
    }
    const { id, name, email } = person
    return {
      party: { userId: null, personId: id, name, email: email?.toLowerCase() ?? null },
      author: visitor.author,
      actor: null,
      shares
    }
  })
}

export async function identifyCaller(context: Context, ref: SubjectRef): Promise<Caller> {
  const [caller] = await identifyCallers(context, [ref])
  return caller ?? { party: nobody, author: null, actor: null, shares: null }
}

/** An id that stands for a person's own, which can be their address, so a page never holds it. */
async function shownIdOf(ref: SubjectRef, personId: string): Promise<string> {
  return hashOf(["workflows", ref.subjectType, ref.subjectId, personId])
}

/** Who a page is told the caller would respond as, or `null` for someone a step can't ask. */
export async function shownAuthorOf({ author, party }: Caller, ref: SubjectRef): Promise<ShownAuthor | null> {
  if (author?.type === "external" && party.personId !== null) {
    return { type: author.type, name: author.name, id: await shownIdOf(ref, party.personId) }
  }
  return author?.type === "user" ? author : null
}

/** Refuses a write from a page that showed someone else, or that nobody known makes. */
export async function requireShownAuthor(
  context: Context,
  caller: Caller,
  ref: SubjectRef,
  shown: ShownAuthor | undefined
): Promise<void> {
  const { party } = caller
  if (!isSomeone(party)) {
    if (context.trusted) {
      refuseInput("Name who's responding, as the call's `author`.")
    }
    throw new WorkflowsError("UNAUTHENTICATED", "Sign in to respond.")
  }
  if (context.trusted || (shown === undefined && party.userId !== null)) {
    return
  }
  if (shown === undefined) {
    throw new WorkflowsError("UNAUTHENTICATED", "Say who you're responding as.")
  }
  const isSame =
    shown.type === "user"
      ? shown.userId === party.userId
      : party.personId !== null && shown.id === (await shownIdOf(ref, party.personId))
  if (!isSame) {
    throw shown.type === "user" && party.userId === null
      ? new WorkflowsError("UNAUTHENTICATED", "You've been signed out. Sign in to respond.")
      : new WorkflowsError("CONFLICT", "Who you're responding as has changed. Reload the page and try again.")
  }
}

/** The roles a caller has in the organization a run belongs to. */
export async function rolesIn(context: Context, { party, actor }: Caller, orgId: string): Promise<readonly string[]> {
  if (actor) {
    return (actor.orgId ?? "") === orgId ? actor.roles : []
  }
  if (party.userId === null) {
    return []
  }
  const [found] = await context.identity.getActorsFor([party.userId], orgId || null)
  return found?.roles ?? []
}

/**
 * The rows of an open step that ask the caller. None when it doesn't, or when a rule leaves them out, such as at a step
 * of a run they started.
 */
export async function rowsAsking(
  context: Context,
  loaded: LoadedRun & { step: StepRow },
  caller: Caller,
  roles: readonly string[]
): Promise<AssignmentRow[]> {
  const { party } = caller
  if (!isSomeone(party)) {
    return []
  }
  const { run, plan, step, assignments, spoken } = loaded
  const addresses = await addressesAmong(
    context.identity,
    [party, starterOf(run), ...assignments.map(partyOf), ...spoken.map((one) => one.party)].filter(isSomeone)
  )
  const requirements = new Map(askedAt(plan, step).map((requirement) => [keyOf(requirement), requirement]))
  return assignments.filter((row) => {
    const requirement = requirements.get(row.requirement)
    if (!requirement || row.check !== null) {
      return false
    }
    const isAsked =
      row.role === null
        ? isSamePerson(partyOf(row), party, addresses)
        : party.userId !== null && roles.includes(row.role)
    return isAsked && !isLeftOut(loaded, step.key, requirement, party, addresses)
  })
}

/** Whether a share lets the person it was made for respond, by the app's rule. Everyone else needs none. */
export async function canRespondHere(
  config: Config,
  { run, plan }: LoadedRun,
  step: StepRow,
  { shares }: Caller
): Promise<boolean> {
  if (shares === null) {
    return true
  }
  const check = config.options.subjects[run.subjectType]?.canApproveWhenShared
  if (!check) {
    return false
  }
  const args = { run: runInfo(run), step: stepInfo(step, definitionAt(plan, step)) }
  for (const share of shares) {
    if ((await check({ share, ...args })) === true) {
      return true
    }
  }
  return false
}
