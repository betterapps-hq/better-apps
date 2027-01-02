import { splitForAddress } from "better-apps/client"
import { featureSignal } from "./session"

type Subject = { subjectType: string; subjectId: string }
type Item = { id: string; signal: AbortSignal; resolve: (value: unknown) => void; reject: (error: unknown) => void }

// Independently bound repositories for the same viewer and action share the current microtask.
const queues = new WeakMap<AbortSignal, Map<string, Item[]>>()

/** Each subject has its own cache entry. Only the request and its cancellation are shared. */
export function batchSubjects<Data>(
  feature: string,
  action: string,
  field: PropertyKey,
  max: number,
  load: (client: object, subjectType: string, ids: string[], signal: AbortSignal) => Promise<Record<string, Data>>
) {
  async function send(client: object, subjectType: string, ids: string[], items: Item[]) {
    const controller = new AbortController()
    function cancel() {
      if (items.every((item) => item.signal.aborted)) {
        controller.abort()
      }
    }
    for (const item of items) {
      item.signal.addEventListener("abort", cancel)
    }
    try {
      const rows = await load(client, subjectType, ids, controller.signal)
      for (const item of items) {
        if (Object.hasOwn(rows, item.id)) {
          item.resolve(rows[item.id]!)
        } else {
          item.reject(new Error("The server omitted a requested subject."))
        }
      }
    } catch (error) {
      for (const item of items) {
        item.reject(error)
      }
    } finally {
      for (const item of items) {
        item.signal.removeEventListener("abort", cancel)
      }
    }
  }

  return (client: object, { subjectType, subjectId }: Subject, signal: AbortSignal): Promise<Data> => {
    const session = featureSignal(client, feature)
    const key = JSON.stringify([action, field, max, subjectType])
    const queue = queues.get(session) ?? new Map<string, Item[]>()
    queues.set(session, queue)
    return new Promise<unknown>((resolve, reject) => {
      const item = { id: subjectId, signal, resolve, reject }
      const pending = queue.get(key)
      if (pending) {
        pending.push(item)
        return
      }
      const items = [item]
      queue.set(key, items)
      queueMicrotask(() => {
        queue.delete(key)
        const waiting = items.filter((entry) => {
          if (!entry.signal.aborted) {
            return true
          }
          entry.reject(entry.signal.reason)
          return false
        })
        let offset = 0
        for (const ids of splitForAddress(
          waiting.map((entry) => entry.id),
          "subjectIds",
          max
        )) {
          void send(client, subjectType, ids, waiting.slice(offset, offset + ids.length))
          offset += ids.length
        }
      })
    }) as Promise<Data>
  }
}
