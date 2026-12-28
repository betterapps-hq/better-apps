import { change, claim, create, send } from "./change.js"
import { changesIn } from "./changesIn.js"
import { withoutUndefined, type Config } from "./config.js"
import { engineOf, findById, orgOf, refuseHidden, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, notFound, refuseInput, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { makeChange } from "./makeChange.js"
import type { Schedule } from "./records.js"
import {
  aboutSchedule,
  canManageSchedule,
  refuseOrgOfOthers,
  runHook,
  scheduleStanding,
  type AboutSchedule
} from "./rules.js"
import { eventTypeModel, resourceModel, scheduleModel, type ScheduleRow } from "./schema.js"
import { toSchedule } from "./views.js"

/** Whose hours a call is about: the caller's own unless it says so, and an organization's locations' with `null`. */
function whoseHours(engine: Engine, asked: Pick<Parsed<"listSchedules">, "userId" | "orgId">): AboutSchedule {
  refuseOrgOfOthers(engine, asked)
  const nameOwner = () =>
    engine.trusted
      ? refuseInput("Name whose hours they are, or `null` for a location's.", ["userId"])
      : requireActor(engine).userId
  const userId = asked.userId === undefined ? nameOwner() : asked.userId
  return aboutSchedule({ userId, orgId: asked.orgId ?? orgOf(engine.actor), id: null })
}

export async function listSchedules(
  config: Config,
  context: Context,
  input: Parsed<"listSchedules">
): Promise<{ schedules: Schedule[]; canManage: boolean }> {
  const engine = engineOf(config, context)
  const whose = whoseHours(engine, input)
  const { canView, canManage } = await scheduleStanding(engine, whose)
  if (!canView) {
    requireActor(engine)
    forbid("You can't see these hours.")
  }
  const rows = await engine.db.findMany<ScheduleRow>({
    model: scheduleModel,
    where: [
      { field: "userId", value: whose.userId },
      ...(whose.userId === null ? [{ field: "orgId", value: whose.orgId }] : [])
    ],
    sortBy: [
      { field: "createdAt", direction: "asc" },
      { field: "id", direction: "asc" }
    ]
  })
  const standings = await Promise.all(rows.map(async (row) => scheduleStanding(engine, aboutSchedule(row))))
  const schedules = rows.filter((_, index) => standings[index]?.canView).map(toSchedule)
  // The one that counts comes first.
  return { schedules: schedules.sort((a, b) => Number(b.isDefault) - Number(a.isDefault)), canManage }
}

async function openSchedule(engine: Engine, scheduleId: string): Promise<{ row: ScheduleRow; canManage: boolean }> {
  const row = (await findById<ScheduleRow>(engine.db, scheduleModel, scheduleId)) ?? refuseHidden(engine, "schedule")
  const { canView, canManage } = await scheduleStanding(engine, aboutSchedule(row))
  return canView ? { row, canManage } : refuseHidden(engine, "schedule")
}

export async function getSchedule(
  config: Config,
  context: Context,
  { scheduleId }: Parsed<"schedule">
): Promise<{ schedule: Schedule; canManage: boolean }> {
  const { row, canManage } = await openSchedule(engineOf(config, context), scheduleId)
  return { schedule: toSchedule(row), canManage }
}

async function openToChange(engine: Engine, scheduleId: string): Promise<ScheduleRow> {
  const { row, canManage } = await openSchedule(engine, scheduleId)
  return canManage ? row : forbid("You can't change these hours.")
}

/** Refuses what's about one person for a location, which nobody books and which hosts nothing. */
function requirePerson({ isDefault, maxPerDay }: Pick<Parsed<"updateSchedule">, "isDefault" | "maxPerDay">): void {
  if (isDefault) {
    refuseInput("A location's hours can't be someone's default schedule.", ["isDefault"])
  }
  if (typeof maxPerDay === "number") {
    refuseInput("A location has no daily limit. It's for a person, or an event type.", ["maxPerDay"])
  }
}

/** Nobody has two defaults, so the one they have stops being it before another becomes it. */
const clearDefault = (userId: string) => ({
  type: "updateMany" as const,
  model: scheduleModel,
  where: [{ field: "defaultKey", value: userId }],
  update: { defaultKey: null }
})

export async function createSchedule(
  config: Config,
  context: Context,
  asked: Parsed<"createSchedule">
): Promise<{ schedule: Schedule }> {
  const engine = engineOf(config, context)
  const whose = whoseHours(engine, asked)
  if (!(await canManageSchedule(engine, whose))) {
    requireActor(engine)
    forbid("You can't change these hours.")
  }
  const { userId: owner } = whose
  const input = await runHook(engine, "createSchedule", { ...asked, userId: owner }, config.inputs.createSchedule)
  const userId = input.userId === undefined ? owner : input.userId
  if (userId === null) {
    requirePerson(input)
  }
  return makeChange(engine, async (draft) => {
    const { name, timeZone, hours, overrides = [], maxPerDay = null } = input
    const isDefault = input.isDefault === true && userId !== null
    if (isDefault) {
      draft.first.push(clearDefault(userId))
      claim(draft, scheduleModel, [{ field: "defaultKey", value: userId }])
    }
    const row = create<ScheduleRow>(draft, scheduleModel, {
      id: crypto.randomUUID(),
      userId,
      orgId: userId === null ? (input.orgId ?? orgOf(engine.actor)) : null,
      name,
      timeZone,
      hours,
      overrides,
      maxPerDay,
      defaultKey: isDefault ? userId : null,
      createdAt: engine.now
    })
    const schedule = toSchedule(row)
    send(draft, "schedule.created", { schedule })
    return { schedule }
  })
}

export async function updateSchedule(
  config: Config,
  context: Context,
  asked: Parsed<"updateSchedule">
): Promise<{ schedule: Schedule }> {
  const engine = engineOf(config, context)
  const before = await openToChange(engine, asked.scheduleId)
  const input = await runHook(engine, "updateSchedule", asked, config.inputs.updateSchedule, {
    schedule: toSchedule(before)
  })
  if (before.userId === null) {
    requirePerson(input)
  }
  return makeChange(engine, async (draft) => {
    const row = (await findById<ScheduleRow>(engine.db, scheduleModel, before.id)) ?? notFound("schedule")
    const { scheduleId: _, ...fields } = input
    const update = withoutUndefined(fields)
    const changed = changesIn(toSchedule(row), update)
    if (changed.length === 0) {
      return { schedule: toSchedule(row) }
    }
    const { isDefault, ...columns } = update
    if (isDefault === true && row.defaultKey === null && row.userId !== null) {
      draft.first.push(clearDefault(row.userId))
      claim(draft, scheduleModel, [{ field: "defaultKey", value: row.userId }])
    }
    change(draft, scheduleModel, row, {
      ...columns,
      ...(isDefault === undefined ? {} : { defaultKey: isDefault ? row.userId : null })
    })
    const schedule = toSchedule(row)
    send(draft, "schedule.updated", { schedule, changed })
    return { schedule }
  })
}

/** Refuses to delete a location's hours while something goes by them, or it would be open day and night. */
async function requireUnused({ db }: Engine, scheduleId: string): Promise<void> {
  const isIn = async (model: string) =>
    db.findOne({ model, where: [{ field: "scheduleId", value: scheduleId }], select: ["id"] })
  const [eventType, resource] = await Promise.all([isIn(eventTypeModel), isIn(resourceModel)])
  if (eventType ?? resource) {
    const user = eventType ? "An event type" : "A resource"
    throw new SchedulingError("CONFLICT", `${user} goes by these hours. Give it others first.`)
  }
}

export async function deleteSchedule(config: Config, context: Context, asked: Parsed<"schedule">): Promise<void> {
  const engine = engineOf(config, context)
  const row = await openToChange(engine, asked.scheduleId)
  await runHook(engine, "deleteSchedule", asked, config.inputs.schedule, { schedule: toSchedule(row) })
  await requireUnused(engine, row.id)
  // The condition is part of the delete, so a schedule that becomes the default meanwhile stays.
  const deleted = await engine.db
    .deleteMany({
      model: scheduleModel,
      where: [
        { field: "id", value: row.id },
        { field: "defaultKey", value: null }
      ]
    })
    .catch(async (error: unknown) => {
      // The database keeps one that something started to go by meanwhile.
      await requireUnused(engine, row.id)
      throw error
    })
  if (deleted === 0) {
    throw new SchedulingError("CONFLICT", "This is the default schedule. Make another one the default first.")
  }
  engine.emit("schedule.removed", { scheduleId: row.id, userId: row.userId, orgId: row.orgId })
}
