import { z } from "zod"
import { longestUrl } from "./url.js"

/** The largest page of a list, and how many it has unless a call says so. */
const largestPage = 100
export const pageSize = 50
/** The most events that a destination can name. With more, it takes all of them. */
const mostEvents = 200
/** The longest that an earlier secret can still count, in hours. */
const longestKept = 7 * 24
export const usuallyKeptHours = 24

const id = z.string().min(1).max(255)
const url = z.string().trim().max(longestUrl, "Use an address of up to 2,048 characters.")
const description = z.string().max(500)
const events = z
  .array(z.string().min(1).max(200))
  .min(1, "Choose at least one event.")
  .max(mostEvents, 'Choose up to 200 events, or ["*"] for all of them.')
  .refine((names) => names.length === 1 || !names.includes("*"), 'Use "*" on its own. It stands for all events.')
  .transform((names) => [...new Set(names)].sort())
const status = z.enum(["enabled", "paused", "disabled"])
// Its types come from the app's own schema, which leaves no room for a comment, so the spec's text is here.
const metadata = z.unknown().optional().describe("The app's own data, as its schema takes it.")
const scalar = z.union([z.string().max(1000), z.number(), z.boolean()])
/** What a list finds by the app's own data. An `undefined` in one is an error, so it never finds everything. */
const metadataFilter = z.record(
  // The name becomes part of a path in the database's own language, where these two mean something.
  z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^"\\]*$/, "Use a name without quotes and backslashes."),
  z.union([scalar.transform((value) => [value]), z.array(scalar).max(100)])
)
/** Whose destinations, when the app's own server says so. */
const whose = {
  orgId: id.nullish().meta({ serverOnly: true }),
  allOrgs: z.boolean().optional().meta({ serverOnly: true })
}
const changes = ["url", "events", "description", "metadata", "status"] as const

/** The checks for what each call takes. */
export const inputs = {
  nothing: z.strictObject({}).optional(),
  eventType: z.strictObject({ type: z.string().min(1).max(200) }),
  list: z
    .strictObject({
      status: z.array(status).optional(),
      metadata: metadataFilter.optional(),
      direction: z.enum(["asc", "desc"]).optional(),
      cursor: z.string().max(500).optional(),
      limit: z.int().min(1).max(largestPage).optional(),
      ...whose
    })
    .optional(),
  create: z.strictObject({ url, events, description: description.optional(), metadata, ...whose }),
  destination: z.strictObject({ destinationId: id }),
  update: z
    .strictObject({
      destinationId: id,
      url: url.optional(),
      events: events.optional(),
      description: description.nullable().optional(),
      metadata,
      status: status.optional()
    })
    .refine((input) => changes.some((name) => input[name] !== undefined), "Change at least one thing."),
  rotateSecret: z.strictObject({
    destinationId: id,
    keepPreviousHours: z.number().min(0).max(longestKept).optional()
  }),
  secret: z.strictObject({ destinationId: id, secretId: id }),
  organization: z.strictObject({ orgId: id }),
  user: z.strictObject({ userId: id })
}

/** What a call gets once its input is checked. */
export type Parsed<Name extends keyof typeof inputs> = z.output<(typeof inputs)[Name]>
