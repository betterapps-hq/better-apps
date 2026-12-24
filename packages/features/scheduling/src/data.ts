// What an app keeps with its event types, events and bookings, typed by the schemas it gives.
import type { InferSchemaInput, InferSchemaOutput, StandardSchemaV1 } from "better-apps"

/** A schema for what an app keeps, such as `z.object({ topic: z.string() })`. It's saved as JSON. */
export type DataSchema = StandardSchemaV1<unknown, Record<string, unknown>>

/** The schema an app gave, `undefined` when it gave none, or both for code that doesn't know the app. */
export type MaybeSchema = DataSchema | undefined

/** What comes back: what the schema makes of it, `null` without one, or any JSON for code that doesn't know the app. */
export type DataOf<Schema extends MaybeSchema> = [Schema] extends [undefined]
  ? null
  : undefined extends Schema
    ? unknown
    : InferSchemaOutput<NonNullable<Schema>>

/** What a call takes under a name: what the schema accepts, or nothing without one. */
export type DataInput<Schema extends MaybeSchema, Key extends string> = [Schema] extends [undefined]
  ? { [Name in Key]?: undefined }
  : undefined extends Schema
    ? { [Name in Key]?: Record<string, unknown> | undefined }
    : Record<never, never> extends InferSchemaInput<NonNullable<Schema>>
      ? { [Name in Key]?: InferSchemaInput<NonNullable<Schema>> | undefined }
      : { [Name in Key]: InferSchemaInput<NonNullable<Schema>> }

/** The same once it's checked, as a before hook gets it. */
export type CheckedData<Schema extends MaybeSchema, Key extends string> = {
  [Name in Key]?: (undefined extends Schema ? Record<string, unknown> : DataOf<Schema>) | undefined
}

export type OneOrMore<Value> = Value | readonly Value[]

type Scalar = string | number | boolean

/** What a filter can compare: the text, the numbers, and the yes or no at the top of what the app keeps. */
export type DataFilter<Schema extends MaybeSchema> = [Schema] extends [undefined]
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
