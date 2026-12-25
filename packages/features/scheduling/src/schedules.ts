import { change, claim, create, send } from "./change.js"
import { changesIn } from "./changesIn.js"
import { withoutUndefined, type Config } from "./config.js"
import { engineOf, findById, requireActor, type Context, type Engine } from "./engine.js"
import { forbid, notFound, refuseInput, SchedulingError } from "./errors.js"
import type { Parsed } from "./inputs.js"
import { makeChange } from "./makeChange.js"
import type { Schedule } from "./records.js"
import { canManageSchedule, canViewSchedule, runHook } from "./rules.js"
import { scheduleModel, type ScheduleRow } from "./schema.js"
import { toSchedule } from "./views.js"

export async function listSchedules(
  config: Config,
  context: Context,
  input: Parsed<"listSchedules">
): Promise<{ schedules: Schedule[]; canManage: boolean }> {
  const engine = engineOf(config, context)
  const userId =
    input.userId ?? (engine.trusted ? refuseInput("Name whose they are.", ["userId"]) : requireActor(engine).userId)
  const canManage = await canManageSchedule(engine, { userId, scheduleId: null })
  if (!canManage && !(await canViewSchedule(engine, { userId, scheduleId: null }))) {
    requireActor(engine)
    forbid("You can't see this person's hours.")
  }
  const rows = await engine.db.findMany<ScheduleRow>({
    model: scheduleModel,
    where: [{ field: "userId", value: userId }],
    sortBy: [
      { field: "createdAt", direction: "asc" },
      { field: "id", direction: "asc" }
    ]
  })
  const seen = await Promise.all(rows.map(async ({ id }) => canViewSchedule(engine, { userId, scheduleId: id })))
  const schedules = rows.filter((_, index) => seen[index]).map(toSchedule)
  // The one that counts comes first.
  return { schedules: schedules.sort((a, b) => Number(b.isDefault) - Number(a.isDefault)), canManage }
}

async function openSchedule(engine: Engine, scheduleId: string): Promise<{ row: ScheduleRow; canManage: boolean }> {
  const row = (await findById<ScheduleRow>(engine.db, scheduleModel, scheduleId)) ?? notFound("schedule")
  const about = { userId: row.userId, scheduleId }
  const canManage = await canManageSchedule(engine, about)
  return canManage || (await canViewSchedule(engine, about)) ? { row, canManage } : notFound("schedule")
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
  return canManage ? row : forbid("You can't change this person's hours.")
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
  const owner =
    asked.userId ?? (engine.trusted ? refuseInput("Name whose it is.", ["userId"]) : requireActor(engine).userId)
  if (!(await canManageSchedule(engine, { userId: owner, scheduleId: null }))) {
    requireActor(engine)
    forbid("You can't change this person's hours.")
  }
  const input = await runHook(engine, "createSchedule", { ...asked, userId: owner }, config.inputs.createSchedule)
  return makeChange(engine, async (draft) => {
    const { name, timeZone, hours, overrides = [], maxPerDay = null, isDefault } = input
    const userId = input.userId ?? owner
    if (isDefault) {
      draft.first.push(clearDefault(userId))
      claim(draft, scheduleModel, [{ field: "defaultKey", value: userId }])
    }
    const row = create<ScheduleRow>(draft, scheduleModel, {
      id: crypto.randomUUID(),
      userId,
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
  return makeChange(engine, async (draft) => {
    const row = (await findById<ScheduleRow>(engine.db, scheduleModel, before.id)) ?? notFound("schedule")
    const { scheduleId: _, ...fields } = input
    const update = withoutUndefined(fields)
    const changed = changesIn(toSchedule(row), update)
    if (changed.length === 0) {
      return { schedule: toSchedule(row) }
    }
    const { isDefault, ...columns } = update
    if (isDefault === true && row.defaultKey === null) {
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

export async function deleteSchedule(config: Config, context: Context, asked: Parsed<"schedule">): Promise<void> {
  const engine = engineOf(config, context)
  const row = await openToChange(engine, asked.scheduleId)
  await runHook(engine, "deleteSchedule", asked, config.inputs.schedule, { schedule: toSchedule(row) })
  // The condition is part of the delete, so a schedule that becomes the default meanwhile stays.
  const deleted = await engine.db.deleteMany({
    model: scheduleModel,
    where: [
      { field: "id", value: row.id },
      { field: "defaultKey", value: null }
    ]
  })
  if (deleted === 0) {
    throw new SchedulingError("CONFLICT", "This is the default schedule. Make another one the default first.")
  }
  engine.emit("schedule.removed", { scheduleId: row.id, userId: row.userId })
}
