import { queryClientFor } from "@better-apps/query"
import type { QueryData as Answer, CallOptions } from "better-apps/client"
import type { ReadName, WriteName } from "./client"
import type { Viewer } from "./records"

type CallName = ReadName | WriteName
type Row = { viewer?: Viewer }
const addIsHost = <Shown extends object>(shown: Shown): Shown => {
  const { viewer } = shown as Row
  return viewer ? { ...shown, viewer: { ...viewer, isHost: viewer.role === "host" } } : shown
}

/** Adds `isHost` to the answer's own `viewer`, or to the one of each row in a list. */
function toShown(answer: unknown): Answer {
  const shown = addIsHost((answer ?? {}) as Answer)
  // `series` is a list, or the only one.
  const rows = Object.entries(shown).filter((entry): entry is [string, Row[]] => Array.isArray(entry[1]))
  return { ...shown, ...Object.fromEntries(rows.map(([name, list]) => [name, list.map(addIsHost)])) }
}

function createCalls(api: Record<CallName, (input: unknown, options: CallOptions) => Promise<unknown>>) {
  /** The key a booking got when its address changed, by the one it had before. */
  const newKeys = new Map<string, string>()
  /** The key that opens a booking now. A page that still has its first one can be several behind. */
  const currentKey = (key: string): string => {
    const next = newKeys.get(key)
    return next === undefined ? key : currentKey(next)
  }

  /** Makes a call, with the key that opens the booking now. */
  const send = async (name: CallName, input: Answer, signal: AbortSignal) => {
    const key = input.key as string | undefined
    const answer = await api[name](key === undefined ? input : { ...input, key: currentKey(key) }, { signal })
    return toShown(answer)
  }

  /** A partial range can make a booked room look free. Finish bounded reads before exposing any rows. */
  async function read(name: ReadName, input: Answer, signal: AbortSignal) {
    const page = await send(name, input, signal)
    const bounded = name === "listEvents" && input.from !== undefined && input.to !== undefined
    if ((!bounded && name !== "listBusyTimes") || !page.cursor) {
      return page
    }
    const field = bounded ? "events" : "busyTimes"
    type CalendarRow = { id?: string }
    const rows: CalendarRow[] = []
    const ids = new Set<string>()
    const cursors = new Set<string>()
    function append(answer: Answer) {
      for (const row of answer[field] as CalendarRow[]) {
        if (bounded && row.id !== undefined) {
          if (ids.has(row.id)) {
            continue
          }
          ids.add(row.id)
        }
        rows.push(row)
      }
    }
    append(page)
    let cursor: unknown = page.cursor
    while (typeof cursor === "string" && cursor) {
      signal.throwIfAborted()
      if (cursors.has(cursor)) {
        throw new Error("The calendar returned a repeated cursor.")
      }
      cursors.add(cursor)
      const next = await send(name, { ...input, cursor }, signal)
      append(next)
      cursor = next.cursor
    }
    return { ...page, [field]: rows, cursor: null }
  }
  return { send, read, currentKey, newKeys }
}
const calls = new WeakMap<object, ReturnType<typeof createCalls>>()
export function schedulingCalls(client: object) {
  let bound = calls.get(queryClientFor(client))
  if (!bound) {
    bound = createCalls((client as { scheduling: Parameters<typeof createCalls>[0] }).scheduling)
    calls.set(queryClientFor(client), bound)
  }
  return bound
}
