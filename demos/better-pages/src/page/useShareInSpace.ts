import { useEffect, useRef } from "react"
import type { Caret } from "../roomRules"
import { useSpaceRoom } from "../spaces/useSpaceRoom"

/** Milliseconds between two carets sent to the space, where they're only watched from a card. */
const waitMs = 250

interface PlaceInSpace {
  pageId: string
  /** The number Yjs gives what this tab writes, or `null` for someone who only reads. */
  writer: number | null
}

/** Tells the space which page the viewer has open, and returns what shares where they're writing in it. */
export function useShareInSpace({ pageId, writer }: PlaceInSpace): (caret: Caret) => void {
  const { share } = useSpaceRoom()
  const latest = useRef<Caret | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    share({ pageId })
    return () => share({ pageId: null })
  }, [share, pageId])

  useEffect(() => {
    share({ writer })
    // Someone who may not write anymore has no caret there either.
    return () => {
      clearTimeout(timer.current)
      timer.current = undefined
      share({ writer: null, caret: null })
    }
  }, [share, writer])

  return (caret) => {
    latest.current = caret
    if (writer !== null) {
      timer.current ??= setTimeout(() => {
        timer.current = undefined
        share({ caret: latest.current })
      }, waitMs)
    }
  }
}
