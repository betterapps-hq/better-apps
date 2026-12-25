import { useEffect, useRef, useState } from "react"
import type { Someone } from "../people/person"

/** Whoever moved their caret last. Each tab has its own clock, so what counts is when the news came in here. */
export function useLatestWriter(writers: readonly Someone[]): Someone | undefined {
  const places = useRef(new Map<string, number>())
  const [latestId, setLatestId] = useState<string | null>(null)
  useEffect(() => {
    for (const { id, metadata } of writers) {
      const at = metadata?.caret?.at
      if (at !== undefined && places.current.get(id) !== at) {
        places.current.set(id, at)
        setLatestId(id)
      }
    }
  }, [writers])
  return writers.find(({ id }) => id === latestId) ?? writers[0]
}
