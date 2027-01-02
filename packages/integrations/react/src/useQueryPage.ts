import { parseQueryKey } from "better-apps/client"
import { useCallback } from "react"

/** Binds the next page to the current key from useQueryRead. */
export function useQueryPage<Name extends string>(
  client: { loadMore(name: Name, input: never): Promise<void> },
  key: string | null,
  cursor: string | null | undefined
) {
  const loadMore = useCallback(async () => {
    if (key !== null) {
      const { name, input } = parseQueryKey<Name, never>(key)
      await client.loadMore(name, input)
    }
  }, [client, key])
  return { hasMore: cursor !== null && cursor !== undefined, loadMore }
}
