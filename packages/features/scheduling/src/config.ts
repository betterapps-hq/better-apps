import type { StandardSchemaV1 } from "better-apps"
import type { Serialized } from "better-apps/client"
import type { z } from "zod"
import { refuseInput, SchedulingError } from "./errors.js"
import { createInputs, type Inputs } from "./inputs.js"
import { defaultLimits, type SchedulingLimits } from "./limits.js"
import type { SchedulingOptions } from "./options.js"
import type { EventSettings, EventTypeSettings } from "./schema.js"

/** The options, checked once when the feature is created. */
export type Config = {
  options: SchedulingOptions
  limits: SchedulingLimits
  /** What an event type's settings are when nobody sets them. */
  eventTypeSettings: EventTypeSettings
  /** The same for an event that a host makes. */
  eventSettings: EventSettings & { durationMinutes: number }
  inputs: Inputs
}

const sharedSettings: Omit<Config["eventSettings"], "waitlist"> = {
  location: null,
  durationMinutes: 30,
  capacity: null,
  intervalMinutes: null,
  bufferBefore: 0,
  bufferAfter: 0,
  minimumBookingNotice: 0,
  availableDaysInFuture: 60,
  maxPerDay: null,
  hours: null,
  requiresConfirmation: false,
  confirmWithin: null,
  minimumRescheduleNotice: 0,
  minimumCancellationNotice: 0,
  disableRescheduling: false,
  disableCancelling: false,
  reminders: [],
  isPublic: false,
  hideHostEmail: false,
  showAttendees: false,
  isLocationPublic: false,
  opensAt: null,
  closesAt: null
}

const builtInSettings: EventTypeSettings = {
  ...sharedSettings,
  description: null,
  availabilityMethod: "maxAvailability",
  minimumBookingNotice: 60,
  recurrence: null,
  maxOccurrences: 1,
  isPaused: false
}

/** An object's fields that aren't `undefined`. */
export function withoutUndefined<Fields extends object>(fields: Fields): Partial<Fields> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Fields>
}

export function resolveConfig(options: SchedulingOptions): Config {
  const limits: SchedulingLimits = { ...defaultLimits, ...withoutUndefined(options.limits ?? {}) }
  for (const [name, limit] of Object.entries(limits)) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`The scheduling limit \`${name}\` must be a whole number, at least 1.`)
    }
  }
  const inputs = createInputs(limits, options.defaults?.event?.waitlist)
  const read = <Settings extends object>(name: "eventType" | "event", schema: z.ZodType<Settings>) => {
    const defaults = schema.safeParse(options.defaults?.[name] ?? {})
    if (!defaults.success) {
      const [issue] = defaults.error.issues
      throw new Error(`The scheduling default \`${name}.${issue?.path.join(".")}\` can't be used: ${issue?.message}`)
    }
    return withoutUndefined(defaults.data)
  }
  return {
    options,
    limits,
    inputs,
    eventTypeSettings: { ...builtInSettings, ...read("eventType", inputs.eventTypeDefaults) },
    eventSettings: { ...sharedSettings, waitlist: null, ...read("event", inputs.eventDefaults) }
  }
}

/** Checks a value, or refuses it with what's wrong. With a `path`, that's where the value was. */
export async function check<Output>(
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown,
  { path = [], message = "That input isn't valid." }: { path?: PropertyKey[]; message?: string } = {}
): Promise<Output> {
  const result = await schema["~standard"].validate(value)
  if (!result.issues) {
    return result.value
  }
  const issues = result.issues.map((issue) => ({ message: issue.message, path: [...path, ...(issue.path ?? [])] }))
  throw new SchedulingError("INVALID_INPUT", message, { issues })
}

const isJson = (value: unknown): boolean =>
  value === null ||
  ["string", "boolean"].includes(typeof value) ||
  (typeof value === "number" && Number.isFinite(value)) ||
  (Array.isArray(value)
    ? value.every(isJson)
    : typeof value === "object" &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
      Object.values(value).every((item) => item === undefined || isJson(item)))

/** The same as it will be when it's read back: dates are text, and what's `undefined` is gone. */
export function toJson<Value>(value: Value): Serialized<Value> {
  const text = JSON.stringify(value)
  return JSON.parse(text)
}

type AppSchema = StandardSchemaV1<unknown, Record<string, unknown>> | undefined
type AppData = Record<string, unknown> | null

const noData = (value: unknown, name: string) =>
  value === undefined || value === null ? null : refuseInput(`This app has no \`${name}\` here.`, [name])

/**
 * What an app keeps with something, checked by its own schema before its hook gets it. Without a schema there's nothing
 * to keep.
 */
export async function checkData(
  schema: AppSchema,
  value: unknown,
  name: "metadata" | "additionalFields",
  /** Where the input has it, when that isn't at the top. */
  inside: readonly (string | number)[] = []
): Promise<AppData> {
  if (!schema) {
    return noData(value, name)
  }
  const path = [...inside, name]
  const data = await check(schema, value ?? {}, { path, message: `The \`${name}\` isn't valid.` })
  if (!isJson(data)) {
    throw new Error(`The scheduling \`${name}\` schema has to return JSON. Check a date with \`z.iso.datetime()\`.`)
  }
  return toJson(data) as Record<string, unknown>
}

/**
 * What the app's hook made of it. The hook has what the schema returned, which the schema may not take a second time,
 * such as a number it made of a text. So only the form is looked at.
 */
export function keptData(schema: AppSchema, value: unknown, name: "metadata" | "additionalFields"): AppData {
  if (!schema || value === undefined || value === null) {
    return noData(value, name)
  }
  if (typeof value !== "object" || Array.isArray(value) || !isJson(value)) {
    throw new Error(`A scheduling hook has to return the \`${name}\` as an object of JSON.`)
  }
  return toJson(value) as Record<string, unknown>
}
