import { parseQueryKey, queryKey, type QueryStore } from "better-apps/client"
import { useCallback, useEffect } from "react"
import { useStore } from "./useStore.js"

/** Keeps one query current while mounted. Pass null to unsubscribe and make refresh a no-op. */
export function useQueryRead<Name extends string>(
  client: Pick<QueryStore<Name, unknown>, "store" | "show" | "load">,
  name: Name,
  input: object | null
) {
  const key = input === null ? null : queryKey(name, input)
  const read = useStore(client.store, ({ reads }) => (key === null ? undefined : reads[key]))
  const person = useStore(client.store, (state) => state.person)
  useEffect(() => {
    if (key !== null) {
      return client.show(name, parseQueryKey(key).input)
    }
  }, [client, name, key])
  const refresh = useCallback(async () => {
    if (key !== null) {
      await client.load(name, parseQueryKey(key).input)
    }
  }, [client, name, key])
  return { key, person, read, refresh }
}
