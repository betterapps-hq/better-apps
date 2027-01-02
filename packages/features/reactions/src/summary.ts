import { query, type QueryOperation } from "@better-apps/query"
import type { Subject } from "./client"
import type { ReactionSummary } from "./feature"

type Summary = ReactionSummary[] | null
type Change = (rows: readonly ReactionSummary[]) => readonly ReactionSummary[]
const loading = new WeakMap<object, Map<string, (Change | null)[]>>()

export function duringRead(client: object, key: string, change: Change | null) {
  loading.get(client)?.get(key)?.push(change)
}

/** Replay the viewer's confirmed edits over a slow read. Another viewer's delta needs a fresh count. */
export function summaries<S extends Subject, Rows>(batch: QueryOperation<S, Rows>) {
  return query("reactions", "listReactions", {
    refetchOnDenial: (denied) => denied.action === "listReactors" && denied.status === 401,
    access: (subject: S, status) =>
      status === 401 ? "session" : JSON.stringify([subject.subjectType, subject.subjectId]),
    async read(client, subject, signal): Promise<Summary> {
      const key = JSON.stringify([subject.subjectType, subject.subjectId])
      const records = loading.get(client) ?? new Map<string, (Change | null)[]>()
      loading.set(client, records)
      const changes: (Change | null)[] = []
      records.set(key, changes)
      try {
        for (;;) {
          changes.length = 0
          // Configured subjects narrow the request. Every record still returns the same summary shape.
          let rows = (await batch.options(client, subject).queryFn({ signal })) as Summary
          signal.throwIfAborted()
          if (rows === null) {
            return null
          }
          if (changes.includes(null)) {
            continue
          }
          for (const change of changes) {
            if (change) {
              rows = [...change(rows)]
            }
          }
          return rows
        }
      } finally {
        if (records.get(key) === changes) {
          records.delete(key)
        }
      }
    }
  })
}
