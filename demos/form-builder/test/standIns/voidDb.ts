import * as schema from "@schema"
import { drizzle } from "drizzle-orm/d1"
import { database } from "../bindings"

export * from "drizzle-orm"
export const db = drizzle(database as never, { schema })
