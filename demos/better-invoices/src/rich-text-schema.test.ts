import { describe, expect, it } from "vite-plus/test"
import { richTextSchema } from "./rich-text-schema"

/** What the server keeps of what a browser sent, or why it refuses it. */
const read = async (body: unknown) => richTextSchema["~standard"].validate(body)

const says = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] })

describe("what the server takes as a formatted comment", () => {
  it("drops anything else the browser sent with it", async () => {
    const sent = says(
      { type: "text", text: "Paid ", marks: [{ type: "bold", attrs: { onclick: "steal()" } }], style: "color: red" },
      { type: "mention", attrs: { id: "ada", name: "Not Ada" } }
    )

    expect(await read(sent)).toEqual({
      value: says({ type: "text", text: "Paid ", marks: [{ type: "bold" }] }, { type: "mention", attrs: { id: "ada" } })
    })
  })

  it.each(["https://example.com/a?b=c", "http://example.com", "mailto:ada@example.com"])(
    "takes a link to %s",
    async (href) => {
      const body = says({ type: "text", text: "here", marks: [{ type: "link", attrs: { href } }] })

      expect(await read(body)).toEqual({ value: body })
    }
  )

  it.each(["javascript:alert(1)", "data:text/html,hi", "ftp://example.com", "/invoices", "example.com"])(
    "refuses a link to %s",
    async (href) => {
      const body = says({ type: "text", text: "here", marks: [{ type: "link", attrs: { href } }] })

      expect((await read(body)).issues).not.toBeUndefined()
    }
  )

  it.each([
    ["only blank lines", says({ type: "text", text: "  " }, { type: "hardBreak" })],
    ["nothing at all", { type: "doc", content: [] }],
    ["an empty list", { type: "doc", content: [{ type: "bulletList", content: [] }] }],
    [
      "a kind of block the editor doesn't have",
      { type: "doc", content: [{ type: "image", attrs: { src: "/x.png" } }] }
    ],
    ["a mention that would break out of its token", says({ type: "mention", attrs: { id: "ada] @[user:grace" } })]
  ])("refuses %s", async (_, body) => {
    expect((await read(body)).issues).not.toBeUndefined()
  })

  it("says that a comment needs some text", async () => {
    const { issues } = await read(says({ type: "text", text: " " }))

    expect(issues?.map(({ message }) => message)).toEqual(["A comment needs some text."])
  })
})
