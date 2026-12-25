import { BetterAppsError, type Actor, type StandardSchemaV1 } from "better-apps"
import { check } from "./config.js"
import { membersAmong, orgOf, requireActor, type Engine } from "./engine.js"
import { forbid, refuseInput, SchedulingError } from "./errors.js"
import type { EventSeries, EventType, ScheduledEvent } from "./records.js"

type OrNew<Record> = Omit<Record, "id"> & { id: string | null }

/** The one event type, event or series that a rule is asked about. What's being made has no id yet. */
export type Subject =
  | { eventType: OrNew<EventType>; event?: undefined; series?: undefined }
  | { eventType?: undefined; event: OrNew<ScheduledEvent>; series?: undefined }
  | { eventType?: undefined; event?: undefined; series: OrNew<EventSeries> }

/** Whether the caller manages something, which they only ever do in the organization they're acting in. */
export async function canManage(
  { config, actor, trusted }: Engine,
  subject: Subject,
  hosts: readonly string[]
): Promise<boolean> {
  if (trusted) {
    return true
  }
  const { orgId } = subject.event ?? subject.eventType ?? subject.series
  if (!actor || orgOf(actor) !== (orgId ?? "")) {
    return false
  }
  const rule = config.options.canManage
  return rule
    ? (await rule({ actor, orgId, hosts, ...subject })) === true
    : !actor.anonymous && hosts.length === 1 && hosts[0] === actor.userId
}

type AboutSchedule = { userId: string; scheduleId: string | null }

/** Whether the rules for schedules are asked about someone: members in an organization, and anyone outside one. */
async function isColleague({ identity }: Engine, actor: Actor, userId: string): Promise<boolean> {
  return (
    actor.userId === userId ||
    actor.orgId === null ||
    (await identity.getActorsFor([userId], actor.orgId)).some((other) => other.userId === userId)
  )
}

export async function canManageSchedule(engine: Engine, about: AboutSchedule): Promise<boolean> {
  const { actor, trusted, config } = engine
  if (trusted) {
    return true
  }
  const rule = config.options.canManageSchedules
  if (!actor || (!rule && actor.userId !== about.userId)) {
    return false
  }
  return rule ? (await isColleague(engine, actor, about.userId)) && (await rule({ actor, ...about })) === true : true
}

export async function canViewSchedule(engine: Engine, about: AboutSchedule): Promise<boolean> {
  const { actor, trusted, config } = engine
  if (trusted || (await canManageSchedule(engine, about))) {
    return true
  }
  const rule = config.options.canViewSchedules
  if (!actor) {
    return false
  }
  return rule
    ? (await isColleague(engine, actor, about.userId)) && (await rule({ actor, ...about })) === true
    : actor.userId === about.userId
}

/** Refuses someone who asks for more than their part, such as another person's name on a booking. */
export function requireStaff(isStaff: boolean, message: string): void {
  if (!isStaff) {
    forbid(message)
  }
}

/**
 * Refuses user ids of people who aren't in an organization. Without one, there are no members to check. With `pathOf`,
 * the refusal is about the first one who isn't.
 */
export async function requireMembers(
  engine: Engine,
  userIds: readonly string[],
  orgId: string,
  {
    message = "Every host has to be a member of the organization.",
    path = ["hosts"],
    pathOf = () => path
  }: { message?: string; path?: string[]; pathOf?: (userId: string) => PropertyKey[] } = {}
): Promise<void> {
  const members = await membersAmong(engine, userIds, orgId)
  const stranger = userIds.find((userId) => !members.has(userId))
  if (stranger !== undefined) {
    refuseInput(message, pathOf(stranger))
  }
}

/** Lets the members of an organization ask about each other, since that tells when someone is free. */
export async function requireAttendees(engine: Engine, attendeeIds: readonly string[], orgId: string): Promise<void> {
  if (!engine.trusted) {
    const { userId } = requireActor(engine)
    if (orgId === "" || !(await membersAmong(engine, [userId], orgId)).has(userId)) {
      forbid("Only the members of the organization can book with others in it.")
    }
  }
  await requireMembers(engine, attendeeIds, orgId, {
    message: "Everyone who comes along has to be a member of the organization.",
    path: ["attendeeIds"]
  })
}

type AnyHook = (args: never) => unknown

/**
 * Runs an app's hook before a call, and checks what it returns as the call's own input was. An error with a code keeps
 * it, and any other becomes `REJECTED_BY_HOOK`. A hook can change what's asked, but not what it's about.
 */
export async function runHook<Input extends Record<string, unknown>>(
  { config, actor, request }: Engine,
  name: string,
  input: Input,
  schema: StandardSchemaV1<unknown, Input>,
  about: Readonly<Record<string, unknown>> = {}
): Promise<Input> {
  const hook = (config.options.hooks?.before as Record<string, AnyHook | undefined> | undefined)?.[name]
  if (!hook) {
    return input
  }
  let changed: unknown
  try {
    // A copy, so what a hook changes in place is seen as a change too.
    changed = await hook({ input: { ...input }, actor, request, ...about } as never)
  } catch (error) {
    if (error instanceof BetterAppsError) {
      throw error
    }
    throw new SchedulingError("REJECTED_BY_HOOK", "This was refused.", { cause: error })
  }
  const result = await check(schema, changed, { message: "The input a hook returned isn't valid." })
  for (const field of ["scheduleId", "eventTypeId", "seriesId", "eventId", "bookingId"]) {
    if (field in input && JSON.stringify(result[field]) !== JSON.stringify(input[field])) {
      throw new Error(`The scheduling hook \`${name}\` changed the \`${field}\`, which says what the call is about.`)
    }
  }
  return result
}
