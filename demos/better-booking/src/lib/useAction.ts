import { useState } from "react"
import { announce } from "./announce"

/**
 * Runs calls that say no by throwing, and says when one is done. `writeError` is why the last one was refused, like the
 * scheduling hooks' own.
 */
export function useAction() {
  const [isPending, setPending] = useState(false)
  const [writeError, setWriteError] = useState<Error | null>(null)

  /** Gives back whether it went through. */
  async function run(change: () => Promise<unknown>, done?: string): Promise<boolean> {
    if (isPending) {
      return false
    }
    setPending(true)
    setWriteError(null)
    let isDone = true
    try {
      await change()
      if (done) {
        announce(done)
      }
    } catch (error) {
      isDone = false
      setWriteError(error instanceof Error ? error : new Error(String(error)))
    }
    setPending(false)
    return isDone
  }

  return { isPending, writeError, run }
}
