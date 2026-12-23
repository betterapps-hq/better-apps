import { getSchema } from "@tiptap/core"
import type { Node } from "@tiptap/pm/model"
import { describe, expect, it } from "vite-plus/test"
import { Doc } from "yjs"
import { extensionsFor } from "./extensions"
import { changeBetween, writerOf } from "./fresh-ink"

const schema = getSchema(extensionsFor(new Doc()))

const letter = (...paragraphs: string[]): Node =>
  schema.node("doc", null, [
    schema.node("title", null, schema.text("Title")),
    ...paragraphs.map((words) => schema.node("paragraph", null, words === "" ? [] : schema.text(words)))
  ])

/** The words a change brought, and the ones it took. */
function change(before: string, after: string) {
  const [old, now] = [letter(before), letter(after)]
  const found = changeBetween(old, now)
  return (
    found && {
      took: old.textBetween(found.start, found.oldEnd),
      brought: now.textBetween(found.start, found.newEnd)
    }
  )
}

describe("what a change brought", () => {
  it("finds new words between the ones that stayed", () => {
    expect(change("Keep bugs", "Keep the good bugs")).toEqual({ took: "", brought: "the good " })
  })

  it("finds a letter typed beside the same one", () => {
    expect(change("cal", "call")).toEqual({ took: "", brought: "l" })
    expect(change("aaa", "aaaa")).toEqual({ took: "", brought: "a" })
  })

  it("finds words that went, and words in the place of others", () => {
    expect(change("Keep the good bugs", "Keep bugs")).toEqual({ took: "the good ", brought: "" })
    expect(change("Keep it", "Keep us")).toEqual({ took: "it", brought: "us" })
  })

  it("finds nothing when nothing changed", () => {
    expect(change("Keep it", "Keep it")).toBeNull()
  })
})

describe("who wrote a change", () => {
  const states = (before: Record<number, number>, after: Record<number, number>) => {
    const toMap = (state: Record<number, number>) =>
      new Map(Object.entries(state).map(([client, clock]) => [Number(client), clock]))
    return { beforeState: toMap(before), afterState: toMap(after) }
  }

  it("is the one page whose changes it has", () => {
    expect(writerOf(states({ 1: 5, 2: 3 }, { 1: 5, 2: 4 }))).toBe(2)
    expect(writerOf(states({ 1: 5 }, { 1: 5, 7: 1 }))).toBe(7)
  })

  it("is nobody when it only deletes, or brings several people's words", () => {
    expect(writerOf(states({ 1: 5 }, { 1: 5 }))).toBeNull()
    expect(writerOf(states({ 1: 5, 2: 3 }, { 1: 6, 2: 4 }))).toBeNull()
  })
})
