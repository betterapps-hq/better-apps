import { getSchema } from "@tiptap/core"
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap"
import { expect, it } from "vite-plus/test"
import { applyUpdate, Doc } from "yjs"
import { extensionsFor } from "../editor/extensions"
import { letters } from "../letters"
import { firstText } from "./first-text"
import { textField } from "./protocol"

it.each(letters)("starts $id with a text the editor takes as it is", ({ id, title }) => {
  const doc = new Doc()
  applyUpdate(doc, firstText(id))
  const text = yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(textField), getSchema(extensionsFor(doc)))
  // Throws when a block isn't where the editor allows it, which would make the editor delete it for everyone.
  text.check()
  expect(text.firstChild?.textContent).toBe(title)
  expect(text.childCount).toBeGreaterThan(3)
})

it("has nothing for a letter that doesn't exist", () => {
  expect(() => firstText("made-up")).toThrow("There's no letter")
})
