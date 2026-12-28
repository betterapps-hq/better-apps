// What an app keeps with a destination, typed by the schema it gives.
import type { InferSchemaInput, InferSchemaOutput, StandardSchemaV1 } from "better-apps"

/** A schema for what an app keeps, such as `z.object({ formId: z.string() })`. It's saved as JSON. */
export type DataSchema = StandardSchemaV1<unknown, Record<string, unknown>>

/** The schema an app gave, `undefined` when it gave none, or both for code that doesn't know the app. */
export type MaybeSchema = DataSchema | undefined

/**
 * What a destination has: what the schema makes of it, or `null` for one from before the app had a schema. Always `null`
 * without one, and any JSON for code that doesn't know the app.
 */
export type MetadataOf<Schema extends MaybeSchema> = [Schema] extends [undefined]
  ? null
  : undefined extends Schema
    ? Record<string, unknown> | null
    : InferSchemaOutput<NonNullable<Schema>> | null

/** What a call takes as `metadata`: what the schema accepts, or nothing without one. */
export type MetadataInput<Schema extends MaybeSchema> = [Schema] extends [undefined]
  ? { metadata?: undefined }
  : undefined extends Schema
    ? { metadata?: Record<string, unknown> | undefined }
    : Record<never, never> extends InferSchemaInput<NonNullable<Schema>>
      ? { metadata?: InferSchemaInput<NonNullable<Schema>> | undefined }
      : { metadata: InferSchemaInput<NonNullable<Schema>> }

type Scalar = string | number | boolean
type OneOrMore<Value> = Value | readonly Value[]

/** What a filter can compare: the text, the numbers, and the yes or no at the top of what the app keeps. */
export type MetadataFilter<Schema extends MaybeSchema> = [Schema] extends [undefined]
  ? undefined
  : undefined extends Schema
    ? Readonly<Record<string, OneOrMore<Scalar>>>
    : {
        [
          Key in keyof InferSchemaOutput<NonNullable<Schema>> as Extract<
            InferSchemaOutput<NonNullable<Schema>>[Key],
            Scalar
          > extends never
            ? never
            : Key
        ]?: OneOrMore<Extract<InferSchemaOutput<NonNullable<Schema>>[Key], Scalar>>
      }
