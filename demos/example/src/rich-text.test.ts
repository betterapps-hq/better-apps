import { describe, expect, it } from "vite-plus/test"
import {
  fromText,
  inlineOf,
  mentionedIn,
  plainText,
  trimmed,
  type Block,
  type Inline,
  type RichText
} from "./rich-text"

const paragraph = (...content: Inline[]): Block => ({ type: "paragraph", content })
const text = (words: string): Inline => ({ type: "text", text: words })
const linked = (words: string, href: string, ...looks: ("bold" | "italic")[]): Inline => ({
  type: "text",
  text: words,
  marks: [...looks.map((type) => ({ type })), { type: "link", attrs: { href } }]
})
const mention = (id: string): Inline => ({ type: "mention", attrs: { id } })
const doc = (...content: Block[]): RichText => ({ type: "doc", content })

const names = (userId: string) => ({ ada: "Ada Lovelace", grace: "Grace Hopper" })[userId]

describe("a comment as plain text", () => {
  it("keeps the shape of lists and quotes", () => {
    const body = doc(
      paragraph(text("Before it goes:")),
      {
        type: "orderedList",
        content: [
          { type: "listItem", content: [paragraph(text("Check the VAT")), paragraph(text("and the address"))] },
          {
            type: "listItem",
            content: [
              paragraph(text("Attach")),
              { type: "bulletList", content: [{ type: "listItem", content: [paragraph(text("the quote"))] }] }
            ]
          }
        ]
      },
      { type: "blockquote", content: [paragraph(text("Net 30,")), paragraph(text("as agreed"))] }
    )

    expect(plainText(body)).toBe(
      [
        "Before it goes:",
        "1. Check the VAT",
        "   and the address",
        "2. Attach",
        "   - the quote",
        "> Net 30,",
        "> as agreed"
      ].join("\n")
    )
  })

  it("names the people it mentions, and says when one has left", () => {
    const body = doc(paragraph(mention("ada"), text(" and "), mention("gone"), { type: "hardBreak" }, text("Look")))

    expect(plainText(body, names)).toBe("@Ada Lovelace and @Former user\nLook")
  })

  it("keeps a mention as a token without names, so what someone typed can't pass for one", () => {
    const body = doc(paragraph(mention("ada"), text(" wrote @[user:grace]")))

    expect(plainText(body)).toBe("@[user:ada] wrote \\@[user:grace]")
  })

  it("adds a link's address after its words, unless they say it already", () => {
    const body = doc(
      paragraph(text("See "), linked("the quote", "https://quotes.example/12"), text(" or ask")),
      paragraph(linked("quotes.example/12", "https://quotes.example/12/")),
      paragraph(linked("ada@example.com", "mailto:ada@example.com"))
    )

    expect(plainText(body)).toBe(
      ["See the quote (https://quotes.example/12) or ask", "quotes.example/12", "ada@example.com"].join("\n")
    )
  })

  it("adds the address once when a link's words look different", () => {
    const href = "https://quotes.example/12"
    const body = doc(paragraph(linked("the ", href), linked("quote", href, "bold")))

    expect(plainText(body)).toBe("the quote (https://quotes.example/12)")
  })

  it("leaves an empty line for an empty paragraph", () => {
    expect(plainText(doc(paragraph(text("One")), { type: "paragraph" }, paragraph(text("Two"))))).toBe("One\n\nTwo")
  })
})

describe("trimming a comment", () => {
  it("takes the blank lines off both ends, and keeps those in between", () => {
    const blank = paragraph(text("  "), { type: "hardBreak" })
    const one = paragraph(text("One"))
    const two = paragraph(text("Two"))

    expect(trimmed(doc({ type: "paragraph" }, blank, one, blank, two, blank))).toEqual(doc(one, blank, two))
  })

  it("keeps a line that only mentions someone", () => {
    const body = doc(paragraph(mention("ada")))

    expect(trimmed(body)).toEqual(body)
  })

  it("leaves nothing of a comment that's only blank lines", () => {
    expect(trimmed(doc({ type: "paragraph" }, paragraph(text(" "))))).toEqual(doc())
  })
})

it("finds everyone a comment mentions once, in lists and quotes too", () => {
  const body = doc(
    { type: "blockquote", content: [paragraph(mention("grace"))] },
    { type: "bulletList", content: [{ type: "listItem", content: [paragraph(mention("ada"), mention("grace"))] }] },
    paragraph(text("Thanks"))
  )

  expect(mentionedIn(body)).toEqual(["grace", "ada"])
})

describe("plain text as a formatted comment", () => {
  it("turns each line into a paragraph, and its tokens into mentions", () => {
    expect(fromText("Ask @[user:ada] first\n\nThanks")).toEqual(
      doc(
        paragraph(text("Ask "), mention("ada"), text(" first")),
        { type: "paragraph", content: [] },
        paragraph(text("Thanks"))
      )
    )
  })

  it("shows an escaped token as what was typed", () => {
    expect(inlineOf("Write \\@[user:ada] to mention Ada")).toEqual([
      text("Write "),
      text("@["),
      text("user:ada] to mention Ada")
    ])
  })
})
