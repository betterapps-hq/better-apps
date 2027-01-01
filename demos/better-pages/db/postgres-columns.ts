import { timestamp } from "drizzle-orm/pg-core"
export { index, primaryKey, uniqueIndex, pgTable as table, text, boolean as flag } from "drizzle-orm/pg-core"
export const time = (name: string) => timestamp(name, { withTimezone: true })
