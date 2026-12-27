// Stands in for `void/db`, which Void's build makes from the app's schema: Drizzle on whichever database is bound.
import * as schema from "@schema"
import { drizzle } from "drizzle-orm/d1"
import { env } from "."

export * from "drizzle-orm"

const clientOf = (database: unknown) => drizzle(database as never, { schema })

let bound: { database: unknown; client: ReturnType<typeof clientOf> } | undefined

export const db = new Proxy({} as ReturnType<typeof clientOf>, {
  get(_, name) {
    if (!bound || bound.database !== env.DB) {
      bound = { database: env.DB, client: clientOf(env.DB) }
    }
    return Reflect.get(bound.client, name) as unknown
  }
})
