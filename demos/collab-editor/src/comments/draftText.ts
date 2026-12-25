// Turns a comment that's being written into the text that's stored, and back to change it.
import { mentionToken } from "@better-apps/mentions"
import type { JSONContent } from "@tiptap/core"
import type { Node } from "@tiptap/pm/model"
import { escapeText, partsOf } from "./commentParts"

/** What was written, with one paragraph on each line. */
export function textIn(doc: Node): string {
  const lines: string[] = []
  doc.forEach((paragraph) => {
    let line = ""
    paragraph.forEach((node) => {
      if (node.type.name === "mention") {
        line += mentionToken((node.attrs as { id: string }).id)
      } else {
        line += node.isText ? escapeText(node.text ?? "") : "\n"
      }
    })
    lines.push(line)
  })
  return lines.join("\n").trim()
}

/** A stored text as the editor's content. */
export const draftOf = (text: string): JSONContent => ({
  type: "doc",
  content: text.split("\n").map((line) => ({
    type: "paragraph",
    content: partsOf(line).map((part) =>
      typeof part === "string" ? { type: "text", text: part } : { type: "mention", attrs: { id: part.userId } }
    )
  }))
})
