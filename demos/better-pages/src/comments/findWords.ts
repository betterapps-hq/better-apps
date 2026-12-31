import { createRelativePositionFromTypeIndex, relativePositionToJSON, XmlElement, XmlText, type Doc } from "yjs"
import { textField } from "../text/protocol"
import type { Words } from "./wordsAnchor"

function* textsIn(parts: readonly unknown[]): Generator<XmlText> {
  for (const part of parts) {
    if (part instanceof XmlText) {
      yield part
    } else if (part instanceof XmlElement) {
      yield* textsIn(part.toArray())
    }
  }
}

const placeAt = (text: XmlText, index: number) =>
  relativePositionToJSON(createRelativePositionFromTypeIndex(text, index)) as Words["anchor"]

/** Finds words in a page's text, as a comment about them points at them. They have to be in one block. */
export function findWords(doc: Doc, quote: string): Words | null {
  for (const text of textsIn(doc.getXmlFragment(textField).toArray())) {
    const plain = (text.toDelta() as { insert: unknown }[])
      .map(({ insert }) => (typeof insert === "string" ? insert : " "))
      .join("")
    const start = plain.indexOf(quote)
    if (start >= 0) {
      return { anchor: placeAt(text, start), head: placeAt(text, start + quote.length), quote }
    }
  }
  return null
}
