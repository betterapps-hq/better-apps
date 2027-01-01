import { integer } from "drizzle-orm/sqlite-core"

export { index, integer, sqliteTable as table, text, uniqueIndex } from "drizzle-orm/sqlite-core"
export const dateColumn = (name: string) => integer(name, { mode: "timestamp_ms" })
export const booleanColumn = (name: string) => integer(name, { mode: "boolean" })
