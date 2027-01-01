import { XmlElement, XmlText, type Doc, type XmlFragment } from "yjs"
import { textField } from "./protocol.ts"

/** A page's title and words, as lists and search have them. */
export interface PageOutline {
  title: string
  /** The words under the title, one block on each line. */
  words: string
}

const most = { title: 200, words: 5000 }

type Part = ReturnType<XmlFragment["toArray"]>[number]

function wordsOf(part: Part | undefined): string {
  if (part instanceof XmlText) {
    return (part.toDelta() as { insert: unknown }[])
      .map(({ insert }) => (typeof insert === "string" ? insert : ""))
      .join("")
  }
  if (part instanceof XmlElement && part.nodeName === "hardBreak") {
    return " "
  }
  return part instanceof XmlElement
    ? part
        .toArray()
        .map(wordsOf)
        .filter(Boolean)
        // Words in a row can be in several pieces, and blocks in blocks each have a line.
        .join(part.get(0) instanceof XmlText ? "" : "\n")
    : ""
}

export function outlineOf(doc: Doc): PageOutline {
  const [title, ...blocks] = doc.getXmlFragment(textField).toArray()
  return {
    title: wordsOf(title).trim().slice(0, most.title),
    words: blocks.map(wordsOf).filter(Boolean).join("\n").slice(0, most.words)
  }
}
