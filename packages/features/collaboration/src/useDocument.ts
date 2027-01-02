import { useEffect, useSyncExternalStore } from "react"
import type { RecordHandle } from "./client.js"
import type { Schema } from "./schema.js"
import type { DocumentHandle } from "./yjs.js"
export function useDocument<S extends Schema>(record: RecordHandle<S>, doc: DocumentHandle<S>) {
  useEffect(() => record.open(), [record])
  return useSyncExternalStore(doc.subscribe, doc.status, doc.status)
}
