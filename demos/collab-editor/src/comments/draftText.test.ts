import { mentionToken } from "@better-apps/mentions"
import { getSchema } from "@tiptap/core"
import { StarterKit } from "@tiptap/starter-kit"
import { describe, expect, it } from "vite-plus/test"
import { draftOf, textIn } from "./draftText"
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
