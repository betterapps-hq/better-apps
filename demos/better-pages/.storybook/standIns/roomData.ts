import { encodeStateAsUpdate, type Doc } from "yjs"
import { findWords } from "../../src/comments/findWords"
import type { Caret } from "../../src/roomRules"
import { firstDoc } from "../../src/text/firstText"

type Reader = { id: string; name: string }
const documents = new Map<string, Doc>()
export const viewers: { reader: Reader; pageId: string; caret: Caret | null }[] = []
export const preview = { reconnecting: false }

/** A fresh set of sample values for each story. No room service or socket is available here. */
export function openRooms() {
  for (const doc of documents.values()) {
    doc.destroy()
  }
  documents.clear()
  viewers.length = 0
  preview.reconnecting = false
}

export function sampleDoc(pageId: string) {
  let doc = documents.get(pageId)
  if (!doc) {
    doc = firstDoc(pageId)
    documents.set(pageId, doc)
  }
  return doc
}

export function showReader(reader: Reader, pageId: string) {
  viewers.push({ reader, pageId, caret: null })
}

export function showWriter(reader: Reader, pageId: string, words: string, selected = false) {
  const range = findWords(sampleDoc(pageId), words)
  if (!range) {
    throw new Error("The sample page is missing the selected words.")
  }
  const { anchor, head } = range
  viewers.push({ reader, pageId, caret: { anchor: selected ? anchor : head, head, at: 0, since: 0 } })
}

export const readPage = ({ subjectId }: { subjectId: string }) => encodeStateAsUpdate(sampleDoc(subjectId))
export const readPeople = () =>
  viewers.map(({ reader, pageId, caret }) => ({
    person: reader.id,
    state: { metadata: { pageId, caret, writer: caret ? 1 : null, revision: 0 } }
  }))

// The existing access and delete stories need no write fence around sample data.
export const rooms = { fence: () => undefined, finish: () => undefined }
export function upgrade(): never {
  throw new Error("Storybook cannot open a Collaboration socket.")
}
