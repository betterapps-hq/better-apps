// Takes what people saved out of a failed query's error, so it can be logged.

/** Where drivers and query builders keep a query's values, beside the message: Drizzle, pg, postgres.js and mysql2. */
const valueKeys = ["query", "params", "parameters", "args", "detail", "where", "sql", "sqlMessage"]

/** What a database's message says before a name from the schema, such as `column "email"`. */
const kindsOfNames = [
  "column",
  "constraint",
  "database",
  "encoding",
  "extension",
  "field",
  "function",
  "index",
  "key",
  "operator",
  "parameter",
  "policy",
  "relation",
  "role",
  "schema",
  "sequence",
  "statement",
  "table",
  "trigger",
  "type",
  "user",
  "variable",
  "view"
]

/** The names in a message, the quote in "doesn't", and in the first group, every other quote. A value starts there. */
const quotes = new RegExp(String.raw`\b(?:${kindsOfNames.join("|")}) (?:'[\w.$-]+'|"[\w.$-]+")|n't\b|(['"])`, "gi")

/** What MySQL says after a value: where it was meant to go. */
const place = / for (?:column|key) '[\w.$-]+'/g

const isDrizzleError = ({ query, params }: Error & { query?: unknown; params?: unknown }): boolean =>
  typeof query === "string" && Array.isArray(params)

/** Text written into a query instead of bound to it, which `''` escapes a quote in. */
const writtenText = /'(?:[^']|'')*'/g

/** Whether an error came from a database or from what sent it a query, by the fields that only those have. */
const isFromDatabase = (error: Error): boolean =>
  isDrizzleError(error) || "severity" in error || "sqlState" in error || "sqlMessage" in error

/**
 * A database's message without the values it names. Whatever is quoted counts as one unless it's known to be a name,
 * since every database has its own ways to say that a value is wrong.
 */
function withoutValues(message: string): string {
  const start = Array.from(message.matchAll(quotes)).find(([, quote]) => quote)?.index
  if (start === undefined) {
    return message
  }
  // Quotes inside a value aren't escaped, so it goes on until the last place where it can end.
  const rest = message.slice(start)
  const lastQuote = rest.lastIndexOf(rest.charAt(0))
  const end = Array.from(rest.matchAll(place)).at(-1)?.index ?? (lastQuote > 0 ? lastQuote + 1 : rest.length)
  return `${message.slice(0, start)}…${withoutValues(rest.slice(end))}`
}

function messageOf(error: Error & { query?: unknown }): string {
  return isDrizzleError(error)
    ? `Failed query: ${String(error.query).replace(writtenText, "'…'")}`
    : withoutValues(error.message)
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
