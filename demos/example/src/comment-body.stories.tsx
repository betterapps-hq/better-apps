import type { Meta, StoryObj } from "@storybook/react-vite"
import { CommentBody, type CommentRecord } from "./comment-body"
import { contentOf, type RichText } from "./rich-text"

/** A comment with only what its words are drawn from. */
const saying = (said: string | RichText) =>
  (typeof said === "string" ? { text: said, body: null } : contentOf(said)) as CommentRecord

const meta = {
  title: "Comments/Body",
  component: CommentBody,
  args: { nameOf: (id) => (id === "grace" ? "Grace Hopper" : undefined), comment: saying("Paid.") }
} satisfies Meta<typeof CommentBody>

export default meta
type Story = StoryObj<typeof meta>

export const PlainText: Story = { args: { comment: saying("Rate agreed by phone.\nThey pay in two parts.") } }

export const Formatted: Story = {
  args: {
    comment: saying({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Two things " },
            { type: "text", text: "before this goes out", marks: [{ type: "bold" }] },
            { type: "text", text: ":" }
          ]
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "mention", attrs: { id: "grace" } },
                    { type: "text", text: " checks the tax against " },
                    {
                      type: "text",
                      text: "the quote",
                      marks: [{ type: "link", attrs: { href: "https://quotes.example/12" } }]
                    }
                  ]
                }
              ]
            },
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "Twelve", marks: [{ type: "strike" }] },
                    { type: "text", text: " " },
                    { type: "text", text: "ten", marks: [{ type: "italic" }] },
                    { type: "text", text: " photos" }
                  ]
                }
              ]
            }
          ]
        },
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Net 30, as agreed" }] }]
        }
      ]
    } as RichText)
  }
}

export const MentionsSomeoneWhoLeft: Story = {
  args: {
    comment: saying({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ask " },
            { type: "mention", attrs: { id: "kim" } },
            { type: "text", text: " for the contract." }
          ]
        }
      ]
    } as RichText)
  }
}
