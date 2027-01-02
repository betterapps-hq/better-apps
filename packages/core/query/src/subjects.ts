import { splitForAddress } from "better-apps/client"

type Subject = { subjectType: string; subjectId: string }
type Item<Data> = { id: string; signal: AbortSignal; resolve: (value: Data) => void; reject: (error: unknown) => void }

/** Each subject has its own cache entry. Only the request and its cancellation are shared. */
export function batchSubjects<Data>(
  max: number,
  load: (client: object, subjectType: string, ids: string[], signal: AbortSignal) => Promise<Record<string, Data>>
) {
  const queues = new WeakMap<object, Map<string, Item<Data>[]>>()

  async function send(client: object, subjectType: string, ids: string[], items: Item<Data>[]) {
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
    const queue = queues.get(client) ?? new Map<string, Item<Data>[]>()
    queues.set(client, queue)
    return new Promise((resolve, reject) => {
      const item = { id: subjectId, signal, resolve, reject }
      const pending = queue.get(subjectType)
      if (pending) {
        pending.push(item)
        return
      }
      const items = [item]
      queue.set(subjectType, items)
      queueMicrotask(() => {
        queue.delete(subjectType)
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
    })
  }
}
