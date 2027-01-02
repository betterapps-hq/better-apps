// What each page says before anyone changes it.
import { Doc, encodeStateAsUpdate, XmlElement, XmlText } from "yjs"
import { samplePages, type SampleBlock, type SampleWords } from "../demo/samplePages.ts"
import { textField } from "./protocol.ts"

type Attribute = string | number | boolean

function element(name: string, children: (XmlElement | XmlText)[], attributes: Record<string, Attribute> = {}) {
  const made = new XmlElement<Record<string, Attribute>>(name)
  for (const [key, value] of Object.entries(attributes)) {
    made.setAttribute(key, value)
  }
  made.insert(0, children)
  // Yjs types an element as having only text attributes, but keeps whatever it's given, as the editor does.
  return made as XmlElement
}

/** Words in a row, each with its marks as the editor names them. */
function wordsOf(...runs: SampleWords): XmlText {
  const text = new XmlText()
  let end = 0
  for (const run of runs) {
    const [said, marks] = typeof run === "string" ? [run, {}] : [run.italic, { italic: {} }]
    text.insert(end, said, marks)
    end += said.length
  }
  return text
}

function blockOf(block: SampleBlock): XmlElement {
  if ("heading" in block) {
    return element("heading", [wordsOf(block.heading)], { level: 2 })
  }
  if ("toDos" in block) {
    const items = block.toDos.map(({ text, isDone = false }) =>
      element("taskItem", [element("paragraph", [wordsOf(text)])], { checked: isDone })
    )
    return element("taskList", items)
  }
  return element("paragraph", [wordsOf(...block.words)])
}

/** A page as it starts: a sample page with its text, and any other with room for a title and a first line. */
export function firstDoc(pageId: string): Doc {
  const sample = samplePages.find(({ id }) => id === pageId)
  const doc = new Doc()
  // Whoever makes it gets the same text, down to the numbers Yjs gives it, which sample comments point at.
  doc.clientID = 1
  doc
    .getXmlFragment(textField)
    .insert(0, [
      element("title", sample ? [wordsOf(sample.title)] : []),
      ...(sample?.blocks.map(blockOf) ?? [element("paragraph", [])])
    ])
  return doc
}

/** A page's first text, as the update that makes it. */
export const firstText = (pageId: string): Uint8Array => encodeStateAsUpdate(firstDoc(pageId))
