import { useEffect, useState } from "react"
import type { CopyNote } from "../server/copies.server"
import { getCopyNotes, mostNotes } from "./copies.functions"

interface CopyNotes {
  /** By the ids of events. One that's `null` is a test. One that isn't in here isn't known yet. */
  notes: ReadonlyMap<string, CopyNote | null>
  /** Whether more is on its way. */
  isReading: boolean
}

/** What copies are of. Each is asked for once, since what an event was about never changes. */
export function useCopyNotes(eventIds: readonly string[]): CopyNotes {
  const [known, setKnown] = useState<ReadonlyMap<string, CopyNote | null>>(new Map())
  const [refused, setRefused] = useState("")
  const wanted = [...new Set(eventIds)]
    .filter((id) => !known.has(id))
    .slice(0, mostNotes)
    .join(" ")

  useEffect(() => {
    if (!wanted) {
      return undefined
    }
    let isWanted = true
    const ids = wanted.split(" ")
    getCopyNotes({ data: { eventIds: ids } })
      .then((notes) => {
        if (isWanted) {
          const found = new Map(notes.map((note) => [note.id, note]))
          setKnown((before) => new Map([...before, ...ids.map((id) => [id, found.get(id) ?? null] as const)]))
        }
      })
      // Without them, each copy still says what kind of event it's of.
      .catch(() => isWanted && setRefused(wanted))
    return () => {
      isWanted = false
    }
  }, [wanted])

  return { notes: known, isReading: wanted !== "" && wanted !== refused }
}
