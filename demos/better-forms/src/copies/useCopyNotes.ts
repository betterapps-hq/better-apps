import { useEffect, useState } from "react"
import type { CopyNote } from "../server/copies.server"
import { responseOf } from "./aboutCopy"
import { getCopyNotes, mostNotes } from "./copies.functions"
import type { Copy } from "./webhooks"

/** A record that copies are about, with when the newest of those happened. */
interface Wanted {
  id: string
  isAnswer: boolean
  at: string
}

/** The records that copies are about, each once. */
function recordsIn(copies: readonly Copy[]): Wanted[] {
  const records = new Map<string, Wanted>()
  for (const copy of copies) {
    const { subjects, timestamp: at } = copy.event
    for (const { subjectId: id } of subjects) {
      const before = records.get(id)
      if (!before || before.at < at) {
        records.set(id, { id, isAnswer: id === responseOf(copy), at })
      }
    }
  }
  return [...records.values()]
}

const idsOf = (records: readonly Wanted[]) => records.map(({ id }) => id)

interface CopyNotes {
  /** By the ids of answers and forms. One that's `null` is deleted. One that isn't in here isn't known yet. */
  notes: ReadonlyMap<string, CopyNote | null>
  /** Whether more is on its way. */
  isReading: boolean
}

/** What the answers and forms are called that copies are about. They're asked for again once something happens to them. */
export function useCopyNotes(copies: readonly Copy[]): CopyNotes {
  const [notes, setNotes] = useState<ReadonlyMap<string, CopyNote | null>>(new Map())
  /** What had happened to each of them by the time it was asked for. */
  const [readAt, setReadAt] = useState<ReadonlyMap<string, string>>(new Map())
  const [refused, setRefused] = useState("")
  const records = recordsIn(copies)
    .filter(({ id, at }) => (readAt.get(id) ?? "") < at)
    .slice(0, mostNotes)
  const wanted = records.length > 0 ? JSON.stringify(records) : ""

  useEffect(() => {
    if (!wanted) {
      return undefined
    }
    let isWanted = true
    const asked = JSON.parse(wanted) as Wanted[]
    const [answers, forms] = [asked.filter(({ isAnswer }) => isAnswer), asked.filter(({ isAnswer }) => !isAnswer)]
    getCopyNotes({ data: { responseIds: idsOf(answers), formIds: idsOf(forms) } })
      .then((read) => {
        if (isWanted) {
          const found = new Map(read.map((note) => [note.id, note]))
          setNotes((before) => new Map([...before, ...asked.map(({ id }) => [id, found.get(id) ?? null] as const)]))
          setReadAt((before) => new Map([...before, ...asked.map(({ id, at }) => [id, at] as const)]))
        }
      })
      // Without them, each copy still says what kind of event it's of.
      .catch(() => isWanted && setRefused(wanted))
    return () => {
      isWanted = false
    }
  }, [wanted])

  return { notes, isReading: wanted !== "" && wanted !== refused }
}
