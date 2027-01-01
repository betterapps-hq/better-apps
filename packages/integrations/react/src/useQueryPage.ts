import { parseQueryKey, type QueryStore } from "better-apps/client"
import { useCallback } from "react"

/** Binds the next page to the current key from useQueryRead. */
export function useQueryPage<Name extends string>(
  client: Pick<QueryStore<Name, unknown>, "loadMore">,
  key: string | null,
  cursor: string | null | undefined
) {
  const loadMore = useCallback(async () => {
    if (key !== null) {
      const { name, input } = parseQueryKey<Name>(key)
      await client.loadMore(name, input)
    }
  }, [client, key])
  return { hasMore: cursor !== null && cursor !== undefined, loadMore }
}
