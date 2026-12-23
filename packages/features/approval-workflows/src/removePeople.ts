import type { Where, WriteOperation } from "better-apps"
import { settle } from "./advanceRun.js"
import type { Config } from "./config.js"
import { isPastDue } from "./deadlines.js"
import type { ForgetData } from "./events.js"
import { planFlow, type Person, type Step } from "./flow.js"
import { engineOf, findIn, type Context, type Engine } from "./loadRun.js"
import { changeFlow } from "./orgFlows.js"
import { getUsers, isSamePerson, nobody, partyOf, starterOf, toParty, userParty, type Party } from "./people.js"
import { dropAssignments } from "./reassign.js"
import type { RemovalStep } from "./removeRecords.js"
import { changeOnce } from "./schedule.js"
import {
  assignmentModel,
  flowModel,
  logModel,
  responseModel,
  runModel,
  type AssignmentRow,
  type FlowRow,
  type LogRow,
  type RunRow
} from "./schema.js"
import { note, updateRun, type Draft } from "./updateRun.js"

/** The most runs a call takes someone off, which takes a few queries for each. */
const runsPerStep = 20

/** How many runs or flows are read at once, under D1's limit of 100 bound parameters, and how often in one delivery. */
const pageSize = 80
const pagesPerDelivery = 10

type Who = ForgetData["who"]

type Store = Pick<Engine, "db">

const noAddresses = new Map<string, string>()

function partyFor(who: Who): Party {
  return "userId" in who ? userParty(who.userId) : { ...nobody, personId: who.personId }
}

/** Who to forget, and what's left of them. */
type Leaver = Pick<ForgetData, "who" | "erasedId" | "name">

const isThem = (party: Party, who: Who) => isSamePerson(party, partyFor(who), noAddresses)

const listsThem = (people: readonly Person[], who: Who) => people.some((person) => isThem(toParty(person), who))

/** Everyone a flow lists by name. */
function peopleIn({ steps, detours = [] }: FlowRow["definition"]): readonly Person[] {
  return [...steps, ...detours].flatMap(({ requires }) =>
    requires.flatMap((one) => ("people" in one ? one.people : []))
  )
}

/** A flow without someone it lists by name, or the same one when it doesn't list them. */
function withoutPerson<Written extends FlowRow["definition"]>(flow: Written, who: Who): Written {
  const strip = <S extends Step>(step: S): S => ({
    ...step,
    requires: step.requires.map((one) =>
      "people" in one ? { ...one, people: one.people.filter((person) => !isThem(toParty(person), who)) } : one
    )
  })
  return listsThem(peopleIn(flow), who)
    ? { ...flow, steps: flow.steps.map(strip), ...(flow.detours ? { detours: flow.detours.map(strip) } : {}) }
    : flow
}

function withoutApprover(approvers: RunRow["approvers"], who: Who): RunRow["approvers"] {
  return Object.values(approvers).some((people) => listsThem(people, who))
    ? Object.fromEntries(
        Object.entries(approvers).map(([word, people]) => [
          word,
          people.filter((person) => !isThem(toParty(person), who))
        ])
      )
    : approvers
}

/** Whether an open run would still ask someone at a step it hasn't got to. */
function wouldAsk(run: RunRow, who: Who): boolean {
  return (
    run.state === "running" &&
    (withoutApprover(run.approvers, who) !== run.approvers ||
      withoutPerson(run.definition, who) !== run.definition ||
      (!run.starterLeft && isThem(starterOf(run), who)))
  )
}

/** Takes someone out of a run that has ended, so renewing it doesn't ask them. Its steps still say who they were for. */
function endedWrites(run: RunRow, { who, erasedId }: Leaver): WriteOperation[] {
  const approvers = withoutApprover(run.approvers, who)
  const definition = erasedId === null ? run.definition : withoutPerson(run.definition, who)
  return approvers === run.approvers && definition === run.definition
    ? []
    : [
        {
          type: "updateMany",
          model: runModel,
          where: [{ field: "id", value: run.id }],
          update: { approvers, definition }
        }
      ]
}

/** Who stands for someone who's been erased, so what they did isn't put down to the app. */
const erased = (personId: string): Party => ({ ...nobody, personId })

/** Takes someone off everything a run asks them, now or later, and counts its open step again. */
async function leave(draft: Draft, { who, erasedId, name }: Leaver): Promise<void> {
  const { run, step } = draft
  const rows = step?.state === "open" ? draft.assignments.filter((row) => row.open && isThem(partyOf(row), who)) : []
  if (rows.length === 0 && !wouldAsk(run, who)) {
    return
  }
  const known = [
    ...rows.map(partyOf),
    starterOf(run),
    ...[...Object.values(run.approvers).flat(), ...peopleIn(run.definition)].map(toParty)
  ].find((party) => isThem(party, who))
  const about = erasedId === null ? { ...partyFor(who), name: name ?? known?.name ?? null } : erased(erasedId)
  run.approvers = withoutApprover(run.approvers, who)
  run.definition = withoutPerson(run.definition, who)
  run.starterLeft ||= isThem(starterOf(run), who)
  draft.plan = planFlow(run.definition)
  const { approvers, definition, starterLeft } = run
  // A change to a run never writes these, so a slower one can't bring them back.
  draft.writes.push({
    type: "updateMany",
    model: runModel,
    where: [{ field: "id", value: run.id }],
    update: { approvers, definition, starterLeft }
  })
  note(draft, "person.removed", { step: rows.length > 0 ? step : null, about })
  if (step && rows.length > 0) {
    dropAssignments(draft, step, rows, "left")
    await settle(draft, step, { isDue: isPastDue(step, draft.engine.now), response: null })
  }
}

/** The conditions for rows that name someone, by the columns that say who. */
function naming(who: Who, columns: { userId: string; personId: string; email?: string }): Where[] {
  if ("userId" in who) {
    return [{ field: columns.userId, value: who.userId }]
  }
  const { personId, email } = columns
  return email === undefined
    ? [{ field: personId, value: who.personId }]
    : [personId, email].map((field): Where => ({ field, value: who.personId, connector: "OR" }))
}

const rowColumns = { userId: "userId", personId: "personId", email: "personEmail" }
const byColumns = { userId: "userId", personId: "personId" }
const aboutColumns = { userId: "aboutUserId", personId: "aboutPersonId" }
const starterColumns = { userId: "starterUserId", personId: "starterPersonId", email: "starterEmail" }

const inRuns = (runIds: readonly string[]): Where => ({ field: "runId", operator: "in", value: runIds })

/** Marks some runs' starter as gone, and keeps a user's name on what they did, for when their account is too. */
async function keepName({ db }: Store, runIds: readonly string[], who: Who, name: string | null): Promise<void> {
  const where = (columns: Parameters<typeof naming>[1]) => [inRuns(runIds), ...naming(who, columns)]
  await db.batch([
    {
      type: "updateMany",
      model: runModel,
      where: [{ field: "id", operator: "in", value: runIds }, ...naming(who, starterColumns)],
      update: { starterLeft: true, ...(name === null ? {} : { starterName: name }) }
    },
    // A person's name is already in every row.
    ...(name === null
      ? []
      : [
          ...[assignmentModel, responseModel, logModel].map((model) => ({
            type: "updateMany" as const,
            model,
            where: where(model === logModel ? byColumns : rowColumns),
            update: { personName: name }
          })),
          { type: "updateMany" as const, model: logModel, where: where(aboutColumns), update: { aboutName: name } }
        ])
  ])
}

/** Takes away everything in some runs that says who someone was, and what they wrote. */
async function eraseFrom({ db }: Store, runIds: readonly string[], who: Who, erasedId: string): Promise<void> {
  const where = (columns: Parameters<typeof naming>[1]) => [inRuns(runIds), ...naming(who, columns)]
  const did = await db.findMany<LogRow>({ model: logModel, where: where(byColumns) })
  const anonymous = { userId: null, personId: erasedId, personName: null }
  await db.batch([
    {
      type: "updateMany",
      model: runModel,
      where: [{ field: "id", operator: "in", value: runIds }, ...naming(who, starterColumns)],
      update: {
        starterLeft: true,
        starterUserId: null,
        starterPersonId: erasedId,
        starterName: null,
        starterEmail: null
      }
    },
    {
      type: "updateMany",
      model: assignmentModel,
      where: where(rowColumns),
      update: { ...anonymous, personEmail: null }
    },
    {
      type: "updateMany",
      model: responseModel,
      where: where(rowColumns),
      update: { ...anonymous, personEmail: null, note: null }
    },
    { type: "updateMany", model: logModel, where: where(byColumns), update: anonymous },
    {
      type: "updateMany",
      model: logModel,
      where: where(aboutColumns),
      update: { aboutUserId: null, aboutPersonId: erasedId, aboutName: null }
    },
    ...did.flatMap(({ id, details: { note: said, ...details } }): WriteOperation[] =>
      said ? [{ type: "updateMany", model: logModel, where: [{ field: "id", value: id }], update: { details } }] : []
    )
  ])
}

type Page = { after: string | null; orgId: string | null }

/** Rows by id, after the last page's, of one organization or all of them. */
async function readPage<Row extends Record<string, unknown>>(
  { db }: Store,
  model: string,
  { after, orgId }: Page
): Promise<Row[]> {
  return db.findMany<Row>({
    model,
    where: orgId === null ? [] : [{ field: "orgId", value: orgId }],
    sortBy: { field: "id", direction: "asc" },
    after: after === null ? undefined : { id: after },
    limit: pageSize
  })
}

/** Takes someone out of a page of organizations' flows. */
async function forgetInFlows(engine: Engine, who: Who, page: Page): Promise<string | null> {
  const flows = await readPage<FlowRow>(engine, flowModel, page)
  for (const { id, definition } of flows) {
    if (withoutPerson(definition, who) !== definition) {
      await changeFlow(
        engine,
        async () => engine.db.findOne<FlowRow>({ model: flowModel, where: [{ field: "id", value: id }] }),
        (row) => {
          const left = withoutPerson(row.definition, who)
          return left === row.definition ? null : { definition: left }
        }
      )
    }
  }
  return flows.length < pageSize ? null : (flows.at(-1)?.id ?? null)
}

/** Takes someone out of a page of runs. */
async function forgetInRuns(engine: Engine, data: ForgetData, page: Page): Promise<string | null> {
  const { who } = data
  const runs = await readPage<RunRow>(engine, runModel, page)
  const ids = runs.map(({ id }) => id)
  if (ids.length === 0) {
    return null
  }
  const [open, made] = await Promise.all([
    findIn<AssignmentRow>(engine.db, assignmentModel, "runId", ids, [
      { field: "open", value: true },
      ...naming(who, rowColumns)
    ]),
    // An earlier delivery that stopped halfway may still have deadlines to schedule.
    findIn<LogRow>(engine.db, logModel, "runId", ids, [{ field: "eventId", value: engine.eventId }])
  ])
  const affected = new Set([
    ...runs.filter((run) => wouldAsk(run, who)).map(({ id }) => id),
    ...[...open, ...made].map(({ runId }) => runId)
  ])
  for (const id of affected) {
    await changeOnce(engine, id, async (draft) => leave(draft, data))
  }
  // Read again, since any of them may have ended since the page was read.
  const ended = (await findIn<RunRow>(engine.db, runModel, "id", ids)).filter(({ state }) => state !== "running")
  const writes = ended.flatMap((run) => endedWrites(run, data))
  if (writes.length > 0) {
    await engine.db.batch(writes)
  }
  await (data.erasedId === null ? keepName(engine, ids, who, data.name) : eraseFrom(engine, ids, who, data.erasedId))
  return runs.length < pageSize ? null : (ids.at(-1) ?? null)
}

/** Handles `person.forget`: goes through every flow and run, some at a time, and says when it's done. */
export async function forget(engine: Engine, data: ForgetData): Promise<void> {
  const { who, orgId } = data
  let { table, after } = data.from
  for (let pages = 0; pages < pagesPerDelivery; pages += 1) {
    const next: string | null =
      table === "flow"
        ? await forgetInFlows(engine, who, { after, orgId })
        : await forgetInRuns(engine, data, { after, orgId })
    after = next
    if (next === null && table === "run") {
      const where = orgId === null ? {} : { orgId: orgId || null }
      if ("userId" in who) {
        engine.emit("user.removed", { userId: who.userId, ...where }, { author: null })
      } else {
        engine.emit("person.removed", { id: who.personId, ...where }, { author: null })
      }
      return
    }
    if (next === null) {
      table = "run"
    }
  }
  // With its own event's removal, so a crash can't leave two of them going.
  engine.emit("person.forget", { ...data, from: { table, after } }, { author: null, later: true })
}

/**
 * Takes someone off the open steps that wait on them, some at a time. The last call leaves the rest to an event: the
 * steps that haven't opened yet, the flows that list them, and the name on everything they've done.
 */
async function remove(
  config: Config,
  context: Context,
  who: Who,
  { orgId, erase = false }: { orgId?: string | null | undefined; erase?: boolean | undefined }
): Promise<RemovalStep> {
  const [user] = "userId" in who && !erase ? await getUsers(context.identity, [who.userId]) : []
  const data: Omit<ForgetData, "from"> = {
    who,
    orgId: orgId === undefined ? null : (orgId ?? ""),
    erasedId: erase ? `erased-${crypto.randomUUID()}` : null,
    name: user?.name ?? null
  }
  const waiting = await context.db.findMany<AssignmentRow>({
    model: assignmentModel,
    where: [
      { field: "open", value: true },
      ...(data.orgId === null ? [] : [{ field: "orgId", value: data.orgId }]),
      ...naming(who, rowColumns)
    ],
    sortBy: [
      { field: "dueBy", direction: "asc" },
      { field: "id", direction: "asc" }
    ],
    limit: runsPerStep
  })
  for (const runId of new Set(waiting.map((row) => row.runId))) {
    await updateRun(engineOf(config, context), runId, async (draft) => leave(draft, data))
  }
  if (waiting.length === runsPerStep) {
    return { done: false }
  }
  context.emit("person.forget", { ...data, from: { table: "flow", after: null } }, { author: null })
  return { done: true }
}

type RemoveOptions = {
  /** The one organization they've left, or `null` for records without one. Everywhere, without it. */
  orgId?: string | null | undefined
  /** Whether to take away their name, id and notes too. */
  erase?: boolean | undefined
}

export type RemoveUserInput = RemoveOptions & { userId: string }

/** The `id` the app gave them, or their email address. */
export type RemovePersonInput = RemoveOptions & { id: string }

export async function removeUser(
  config: Config,
  context: Context,
  { userId, ...options }: RemoveUserInput
): Promise<RemovalStep> {
  return remove(config, context, { userId }, options)
}

export async function removePerson(
  config: Config,
  context: Context,
  { id, ...options }: RemovePersonInput
): Promise<RemovalStep> {
  // An address counts whatever its case, as it does everywhere else.
  return remove(config, context, { personId: id.includes("@") ? id.toLowerCase() : id }, options)
}
