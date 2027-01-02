import { readFileSync } from "node:fs"
import { expect, it } from "vite-plus/test"
import * as Y from "yjs"
import { frames, receiver, join, counter, tags, hex } from "./wire.js"

it("encodes the same frames as Yrs and merges the two paragraph histories in either order", () => {
  const data = JSON.parse(
    readFileSync(new URL("../../../../servers/collaboration/tests/paragraph.json", import.meta.url), "utf8")
  ) as Record<string, string>
  const bytes = (key: string) => Uint8Array.from(Buffer.from(data[key]!, "hex"))
  const g = "11".repeat(16),
    writer = new Uint8Array(16).fill(34)
  for (const [tag, key, end] of [
    [tags.change, "change", bytes("ada")],
    [tags.saved, "saved", counter(2n)]
  ] as const) {
    const packet = { tag, body: join(writer, counter(1n), end) }
    expect(hex([...frames(packet, g)][0]!)).toBe(data[key])
    expect(receiver(g)(bytes(key))).toEqual(packet)
  }
  for (const order of [
    ["ada", "ben", "append", "remove"],
    ["ben", "ada", "remove", "append"]
  ]) {
    const doc = new Y.Doc()
    const content = doc.getXmlFragment("content")
    for (const step of ["seed", ...order]) {
      Y.applyUpdate(doc, bytes(step))
    }
    expect(content.toString()).toBe("<paragraph>Ship it at noon. OK</paragraph>")
    doc.destroy()
  }
})
