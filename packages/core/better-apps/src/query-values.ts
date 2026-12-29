// Takes what people saved out of a failed query's error, so it can be logged.

/** Where drivers and query builders keep a query's values, beside the message: Drizzle, pg, postgres.js and mysql2. */
const valueKeys = ["query", "params", "parameters", "args", "detail", "where", "sql", "sqlMessage"]

/** The values a database names in its messages: a duplicate key's, or one that doesn't fit its column. */
const namedValue = /^(.*?(?:Duplicate entry|value:|invalid input [^:]*:) )(?:'.*'(?= for )|".*"$)/s

const isDrizzleError = ({ query, params }: Error & { query?: unknown; params?: unknown }): boolean =>
  typeof query === "string" && Array.isArray(params)

/** Text written into a query instead of bound to it, which `''` escapes a quote in. */
const writtenText = /'(?:[^']|'')*'/g

/** Whether an error came from a database or from what sent it a query, by the fields that only those have. */
const isFromDatabase = (error: Error): boolean =>
  isDrizzleError(error) || "severity" in error || "sqlState" in error || "sqlMessage" in error

function messageOf(error: Error & { query?: unknown }): string {
  return isDrizzleError(error)
    ? `Failed query: ${String(error.query).replace(writtenText, "'…'")}`
    : error.message.replace(namedValue, "$1…")
}

/**
 * Takes the values out of an error of a failed query, and out of the errors that caused it, so logging it doesn't log
 * what people saved, such as their names and addresses. The query, the database's reason and its code stay. The error is
 * changed in place, so it keeps its class, and any other error stays as it is.
 */
export function hideQueryValues(error: unknown): void {
  const seen = new Set<unknown>()
  let current = error
  let isDatabaseError = false
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current)
    // What caused a database's error is one too, whatever fields it has.
    isDatabaseError ||= isFromDatabase(current)
    if (isDatabaseError) {
      const [before, after] = [current.message, messageOf(current)]
      // A stack starts with the message as it was. Frozen errors can't be changed, which `Reflect` doesn't throw for.
      Reflect.set(
        current,
        "stack",
        current.stack?.replace(before, () => after)
      )
      Reflect.set(current, "message", after)
      for (const key of valueKeys) {
        Reflect.deleteProperty(current, key)
      }
    }
    current = current.cause
  }
}
