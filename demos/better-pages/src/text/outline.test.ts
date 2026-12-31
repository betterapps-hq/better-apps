import { describe, expect, it } from "vite-plus/test"
import { Doc, XmlElement, XmlText } from "yjs"
import { outlineOf } from "./outline"
import { textField } from "./protocol"

const block = (name: string, ...parts: (string | XmlElement)[]) => {
  const element = new XmlElement(name)
  element.insert(
    0,
    parts.map((part) => (typeof part === "string" ? new XmlText(part) : part))
  )
  return element
}

const outlineWith = (...blocks: XmlElement[]) => {
  const doc = new Doc()
  doc.getXmlFragment(textField).insert(0, blocks)
  return outlineOf(doc)
}

describe("outlineOf", () => {
  it("has the title, and the words under it with a line for each block", () => {
    expect(
      outlineWith(
        block("heading", " Running order "),
        block("paragraph", "Ten: doors open."),
        block("paragraph"),
        block("bulletList", block("listItem", block("paragraph", "Tea")), block("listItem", block("paragraph", "Milk")))
      )
    ).toEqual({ title: "Running order", words: "Ten: doors open.\nTea\nMilk" })
  })

  it("keeps words on both sides of a line break in a block apart", () => {
    expect(
      outlineWith(block("heading", "Address"), block("paragraph", "Museum Lane 1", block("hardBreak"), "Back door"))
    ).toEqual({ title: "Address", words: "Museum Lane 1 Back door" })
  })

  it("is empty for a page nobody has written in", () => {
    expect(outlineWith()).toEqual({ title: "", words: "" })
  })

  it("only has the start of a long page", () => {
    const { title, words } = outlineWith(block("heading", "t".repeat(300)), block("paragraph", "w".repeat(6000)))
    expect([title.length, words.length]).toEqual([200, 5000])
  })
})
