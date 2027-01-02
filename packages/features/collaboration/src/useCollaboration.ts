import { useEffect, useSyncExternalStore } from "react"
import type { RecordHandle } from "./client.js"
import type { Schema } from "./schema.js"
export function useCollaboration<S extends Schema>(record: RecordHandle<S>) {
  useEffect(() => record.open(), [record])
  return useSyncExternalStore(record.subscribe, record.snapshot, record.snapshot)
}
