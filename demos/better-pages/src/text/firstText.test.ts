import { expect, it } from "vite-plus/test"
import { applyUpdate, Doc } from "yjs"
import { samplePages } from "../demo/samplePages"
import { firstDoc, firstText } from "./firstText"
import { outlineOf } from "./outline"
import { textField } from "./protocol"

it.each(samplePages)("starts “$title” with its title and words", ({ id, title }) => {
  const { title: written, words } = outlineOf(firstDoc(id))
  expect(written).toBe(title)
  expect(words.split("\n").length).toBeGreaterThan(1)
})

it("starts any other page empty, with a title and a line to write on", () => {
  const doc = firstDoc("new")
  expect(outlineOf(doc)).toEqual({ title: "", words: "" })
  expect(doc.getXmlFragment(textField).toString()).toBe("<title></title><paragraph></paragraph>")
})

it("makes the same text each time, so what points into it stays right", () => {
  const [{ id }] = samplePages
  const copy = new Doc()
  applyUpdate(copy, firstText(id))
  applyUpdate(copy, firstText(id))
  expect(outlineOf(copy)).toEqual(outlineOf(firstDoc(id)))
})
