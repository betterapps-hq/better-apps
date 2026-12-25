import { mentionToken } from "@better-apps/mentions"
import { Editor, getSchema } from "@tiptap/core"
import { StarterKit } from "@tiptap/starter-kit"
import { describe, expect, it } from "vite-plus/test"
import { draftOf, putBack, textIn } from "./draftText"
import { Mention } from "./mentionNode"

const schema = getSchema([StarterKit, Mention])
const roundTrip = (text: string) => textIn(schema.nodeFromJSON(draftOf(text)))

describe("textIn", () => {
  it("gives back what was stored, with its lines and mentions", () => {
    const text = `Hi ${mentionToken("ada")},\n\nline two`
    expect(roundTrip(text)).toBe(text)
  })

  it("leaves out empty lines around it", () => {
    expect(roundTrip("\n Hello \n\n")).toBe("Hello")
  })
})

describe("putBack", () => {
  const editorWith = (text: string) =>
    new Editor({ element: null, extensions: [StarterKit, Mention], content: draftOf(text) })

  it("fills an empty editor", () => {
    const editor = editorWith("")
    putBack(editor, `Hi ${mentionToken("ada")}`)
    expect(textIn(editor.state.doc)).toBe(`Hi ${mentionToken("ada")}`)
  })

  it("keeps what was written since, below it, and the caret where it was", () => {
    const editor = editorWith("and another thing")
    editor.commands.setTextSelection(4)
    putBack(editor, "line one\nline two")
    expect(textIn(editor.state.doc)).toBe("line one\nline two\nand another thing")
    expect(editor.state.selection.$from.parentOffset).toBe(3)
    expect(editor.state.selection.$from.parent.textContent).toBe("and another thing")
  })
})
