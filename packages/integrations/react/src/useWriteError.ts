import { BetterAppsClientError } from "better-apps/client"
import { useCallback, useState } from "react"

type Attempt = { about: string; error: Error | null }

const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))

/**
 * Tracks the latest write for a record or list. Include the session in `about` or call `clear` on reset.
 * Each call to `run` returns its own result or null. Use `refuse` for a local validation failure.
 */
export function useWriteError(about: string) {
  const [latest, setLatest] = useState<Attempt | null>(null)
  if (latest && latest.about !== about) {
    setLatest(null)
  }
  const clear = useCallback(() => setLatest(null), [])
  const refuse = useCallback(
    (error: unknown) => {
      setLatest({ about, error: asError(error) })
      return null
    },
    [about]
  )
  const run = useCallback(
    async <Result>(write: () => Promise<Result>): Promise<Result | null> => {
      // The attempt itself identifies this request, even when two saves have identical inputs.
      const attempt = { about, error: null }
      setLatest(attempt)
      try {
        return await write()
      } catch (caught) {
        if (!(caught instanceof BetterAppsClientError && caught.code === "ABORTED")) {
          const error = asError(caught)
          setLatest((current) => (current === attempt ? { about, error } : current))
        }
        return null
      }
    },
    [about]
  )
  return { run, refuse, clear, writeError: latest?.error ?? null }
}
