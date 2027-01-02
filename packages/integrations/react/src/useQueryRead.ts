import type { ReadSource } from "@better-apps/query"
import { parseQueryKey, queryKey } from "better-apps/client"
import { useCallback, useEffect, useSyncExternalStore } from "react"
import { useStore } from "./useStore"

/** Keeps one query current while mounted. Pass null to unsubscribe and make refresh a no-op. */
export function useQueryRead<Name extends string>(
  client: ReadSource & { show(name: Name, input: never): () => void; load(name: Name, input: never): Promise<void> },
  name: Name,
  input: object | null
) {
  const key = input === null ? null : queryKey(name, input)
  const snapshot = () => (key === null ? undefined : client.snapshot(name, parseQueryKey(key).input))
  const read = useSyncExternalStore(client.subscribe, snapshot, snapshot)
  const person = useStore(client.activity, (state) => state.person)
  useEffect(() => {
    if (key !== null) {
      return client.show(name, parseQueryKey<Name, never>(key).input)
    }
  }, [client, name, key])
  const refresh = useCallback(async () => {
    if (key !== null) {
      await client.load(name, parseQueryKey<Name, never>(key).input)
    }
  }, [client, name, key])
  return { key, person, read, refresh }
}
