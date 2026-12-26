import type { Where } from "better-apps"
import { settle } from "./advanceRun.js"
import type { Config } from "./config.js"
import { isPastDue } from "./deadlines.js"
import { WorkflowsError } from "./errors.js"
import type { ForgetData } from "./events.js"
import { planFlow, type Person, type Step } from "./flow.js"
import { engineOf, findIn, findRun, type Context, type Engine } from "./loadRun.js"
import { changeFlow } from "./orgFlows.js"
import { getUsers, isSamePerson, nobody, partyOf, starterOf, toParty, userParty, type Party } from "./people.js"
import { shareOf, type Share } from "./queries.js"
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
import { maxAttempts, note, updateRun, type Draft } from "./updateRun.js"

/** The most of the steps that wait on someone that a call looks at. */
const waitingPerStep = 10

/** How many runs or flows are read at once, under D1's limit of 100 bound parameters. */
const pageSize = 80

/** What naming or erasing someone in the runs a page finished takes, and what the page takes besides changing any. */
const nameQueries = 5
const pageQueries = 4 + nameQueries

/** What taking someone out of a flow takes. */
const flowQueries = 2

/** What taking someone out of an open run that isn't waiting on them takes, and out of one that has ended. */
const openQueries = 11
const endedQueries = 3

/**
 * What a run that waits on them may take, since it can move on to a step that asks many people. That's all a delivery has
 * left once it has read its first pages, so such a run only goes first, and each gets a delivery or a call where it fits.
 */
const waitingQueries = 36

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

/** What a run that has ended lists without someone, or `null` when it doesn't list them. */
function withoutLeaver(run: RunRow, { who, erasedId }: Leaver): Pick<RunRow, "approvers" | "definition"> | null {
  const approvers = withoutApprover(run.approvers, who)
  // Its steps still say who they were for, unless they're erased.
  const definition = erasedId === null ? run.definition : withoutPerson(run.definition, who)
  return approvers === run.approvers && definition === run.definition ? null : { approvers, definition }
}

/**
 * Takes someone out of a run that has ended, so renewing it doesn't ask them. That isn't in its history, so `removals`
 * shows when someone else was taken out meanwhile, and the change is worked out again.
 */
async function leaveEnded({ db }: Store, ended: RunRow, leaver: Leaver): Promise<void> {
  let run: RunRow | null = ended
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const left = run && withoutLeaver(run, leaver)
    if (!run || !left) {
      return
    }
    const { id, removals } = run
    const where: Where[] = [
      { field: "id", value: id },
      { field: "removals", value: removals }
    ]
    if (await db.incrementOne({ model: runModel, where, increment: { removals: 1 }, set: left })) {
      return
    }
    run = await findRun(db, id)
  }
  throw new WorkflowsError("CONFLICT", "Too many people changed this at once. Try again.")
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

/** Takes away everything in some runs that says who someone was, and what they wrote besides the notes in the history. */
async function eraseFrom({ db }: Store, runIds: readonly string[], who: Who, erasedId: string): Promise<void> {
  const where = (columns: Parameters<typeof naming>[1]) => [inRuns(runIds), ...naming(who, columns)]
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
      update: { ...anonymous, personEmail: null, note: null, sentHash: null }
    },
    { type: "updateMany", model: logModel, where: where(byColumns), update: anonymous },
    {
      type: "updateMany",
      model: logModel,
      where: where(aboutColumns),
      update: { aboutUserId: null, aboutPersonId: erasedId, aboutName: null }
    }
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

/** How far a page got: the last row it finished, and whether it was the last page or ran out of queries. */
type PageEnd = { after: string | null; end: "rows" | "page" | "queries" }

function endOf(rows: readonly { id: string }[], finished: number, page: Page): PageEnd {
  const after = rows[finished - 1]?.id ?? page.after
  if (finished < rows.length) {
    return { after, end: "queries" }
  }
  return { after, end: rows.length < pageSize ? "rows" : "page" }
}

/** Does the rows of a page in order until one doesn't fit, and returns how many it finished. */
async function finishRows<Row>(rows: readonly Row[], work: (row: Row) => Promise<boolean>): Promise<number> {
  for (const [index, row] of rows.entries()) {
    if (!(await work(row))) {
      return index
    }
  }
  return rows.length
}

/** Takes someone out of a page of organizations' flows. */
async function forgetInFlows({ engine, hasRoomFor }: Share, { who }: ForgetData, page: Page): Promise<PageEnd> {
  const flows = await readPage<FlowRow>(engine, flowModel, page)
  const finished = await finishRows(flows, async ({ id, definition }) => {
    if (withoutPerson(definition, who) === definition) {
      return true
    }
    if (!hasRoomFor(flowQueries)) {
      return false
    }
    await changeFlow(
      engine,
      async () => engine.db.findOne<FlowRow>({ model: flowModel, where: [{ field: "id", value: id }] }),
      (row) => {
        const left = withoutPerson(row.definition, who)
        return left === row.definition ? null : { definition: left }
      }
    )
    return true
  })
  return endOf(flows, finished, page)
}

/** Takes someone out of a page of runs. */
async function forgetInRuns({ engine, hasRoomFor }: Share, data: ForgetData, page: Page): Promise<PageEnd> {
  const { who, erasedId } = data
  const { db, eventId } = engine
  const runs = await readPage<RunRow>(engine, runModel, page)
  const ids = runs.map(({ id }) => id)
  const [open, made, did] = await Promise.all([
    findIn<AssignmentRow>(db, assignmentModel, "runId", ids, [
      { field: "open", value: true },
      ...naming(who, rowColumns)
    ]),
    // An earlier delivery that stopped halfway may still have deadlines to schedule.
    findIn<LogRow>(db, logModel, "runId", ids, [{ field: "eventId", value: eventId }]),
    erasedId === null ? [] : findIn<LogRow>(db, logModel, "runId", ids, naming(who, byColumns))
  ])
  const waiting = new Set(open.map(({ runId }) => runId))
  const changed = new Set(made.map(({ runId }) => runId))
  const fits = (queries: number) => hasRoomFor(queries + nameQueries)

  const finished = await finishRows(runs, async (run) => {
    let ended = run.state === "running" ? null : run
    if (waiting.has(run.id) || changed.has(run.id) || wouldAsk(run, who)) {
      if (!fits(waiting.has(run.id) ? waitingQueries : openQueries)) {
        return false
      }
      await changeOnce(engine, run.id, async (draft) => {
        // It may have ended since the page was read.
        ended = draft.run.state === "running" ? null : draft.run
        await leave(draft, data)
      })
    }
    if (ended && withoutLeaver(ended, data)) {
      if (!fits(endedQueries)) {
        return false
      }
      await leaveEnded(engine, ended, data)
    }
    for (const { id, runId, details } of did) {
      const { note: said, ...rest } = details
      if (runId === run.id && said) {
        // The ones that are gone by now stay gone, so a run with many of them gets there too.
        if (!fits(1)) {
          return false
        }
        await db.updateMany({ model: logModel, where: [{ field: "id", value: id }], update: { details: rest } })
      }
    }
    return true
  })

  const done = ids.slice(0, finished)
  if (done.length > 0) {
    await (erasedId === null ? keepName(engine, done, who, data.name) : eraseFrom(engine, done, who, erasedId))
  }
  return endOf(runs, finished, page)
}

/** Handles `person.forget`: goes through every flow and run, some at a time, and says when it's done. */
export async function forget(given: Engine, data: ForgetData): Promise<void> {
  const { who, orgId } = data
  const share = shareOf(given)
  const { engine, hasRoomFor } = share
  let { table, after } = data.from
  let end: PageEnd["end"] = "page"
  while (end !== "queries" && hasRoomFor(pageQueries)) {
    const forgetIn = table === "flow" ? forgetInFlows : forgetInRuns
    ;({ after, end } = await forgetIn(share, data, { after, orgId }))
    if (end === "rows" && table === "run") {
      const where = orgId === null ? {} : { orgId: orgId || null }
      if ("userId" in who) {
        engine.emit("user.removed", { userId: who.userId, ...where }, { author: null })
      } else {
        engine.emit("person.removed", { id: who.personId, ...where }, { author: null })
      }
      return
    }
    if (end === "rows") {
      table = "run"
      after = null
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
  const { engine, hasRoomFor } = shareOf(engineOf(config, context))
  const [user] = "userId" in who && !erase ? await getUsers(engine.identity, [who.userId]) : []
  const data: Omit<ForgetData, "from"> = {
    who,
    orgId: orgId === undefined ? null : (orgId ?? ""),
    erasedId: erase ? `erased-${crypto.randomUUID()}` : null,
    name: user?.name ?? null
  }
  const waiting = await engine.db.findMany<AssignmentRow>({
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
    limit: waitingPerStep
  })
  for (const runId of new Set(waiting.map((row) => row.runId))) {
    if (!hasRoomFor(waitingQueries)) {
      return { done: false }
    }
    await updateRun(engine, runId, async (draft) => leave(draft, data))
  }
  if (waiting.length === waitingPerStep) {
    return { done: false }
  }
  // Later, since this request may have made as many queries as it can.
  engine.emit("person.forget", { ...data, from: { table: "flow", after: null } }, { author: null, later: true })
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
