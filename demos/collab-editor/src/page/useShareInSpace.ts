import { useEffect, useRef } from "react"
import type { Caret } from "../roomRules"
import { useSpaceRoom } from "../spaces/useSpaceRoom"

/** Milliseconds between two carets sent to the space, where they're only watched from a card. */
const waitMs = 250

interface PlaceInSpace {
  pageId: string
  /** The number Yjs gives what this tab writes. */
  writer: number
  /** Whether the viewer may write, and not only read along. */
  isWriter: boolean
}

/** Tells the space which page the viewer has open, and returns what shares where they're writing in it. */
export function useShareInSpace({ pageId, writer, isWriter }: PlaceInSpace): (caret: Caret) => void {
  const { share } = useSpaceRoom()
  const latest = useRef<Caret | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    share({ pageId, writer, caret: null })
    return () => {
      clearTimeout(timer.current)
      timer.current = undefined
      share({ pageId: null, writer: null, caret: null })
    }
  }, [share, pageId, writer])

  return (caret) => {
    latest.current = caret
    if (isWriter) {
      timer.current ??= setTimeout(() => {
        timer.current = undefined
        share({ caret: latest.current })
      }, waitMs)
    }
  }
}
