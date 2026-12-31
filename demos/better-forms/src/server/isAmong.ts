import type { SQL, SQLWrapper } from "drizzle-orm"
import { sql } from "void/db"

/** Whether a column is one of these. They go along as one value, since D1 takes only 100 in a statement. */
export const isAmong = (column: SQLWrapper, values: readonly string[]): SQL =>
  sql`${column} in (select value from json_each(${JSON.stringify(values)}))`
