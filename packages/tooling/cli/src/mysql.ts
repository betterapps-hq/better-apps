import type { FieldAttribute } from "better-apps"

/** The bytes that MySQL lets one index take. A character of text takes four. */
const mysqlIndexBytes = 3072

/** The bytes that columns without text take of an index. A number takes up to eight. */
const bytesByType: Readonly<Record<string, number>> = { date: 7, boolean: 1 }

const isText = ({ type }: FieldAttribute) => type === "string" || Array.isArray(type)

/** The longest that every text column of an index can be, up to 255 characters. */
export function longestText(columns: readonly FieldAttribute[]): number {
  const others = columns.filter((column) => !isText(column))
  const left = others.reduce((bytes, { type }) => bytes - (bytesByType[String(type)] ?? 8), mysqlIndexBytes)
  return Math.min(255, Math.floor(left / 4 / (columns.length - others.length)))
}
