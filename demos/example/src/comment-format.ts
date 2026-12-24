import { defineFormat } from "@better-apps/comments"
import { z } from "zod"
import { mentionedIn, plainText, trimmed, type Block, type Inline, type Mark, type RichText } from "./rich-text.ts"

const mark: z.ZodType<Mark> = z.union([
  z.object({ type: z.enum(["bold", "italic", "strike"]) }),
  z.object({
    type: z.literal("link"),
    attrs: z.object({ href: z.url({ protocol: /^(?:https?|mailto)$/ }) })
  })
])

const inline: z.ZodType<Inline> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().min(1), marks: z.array(mark).optional() }),
  z.object({ type: z.literal("mention"), attrs: z.object({ id: z.string().regex(/^[^\]\s]{1,255}$/) }) }),
  z.object({ type: z.literal("hardBreak") })
])

const blocks = z.lazy(() => z.array(block).min(1))

const block: z.ZodType<Block> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("paragraph"), content: z.array(inline).optional() }),
  z.object({ type: z.literal("blockquote"), content: blocks }),
  z.object({
    type: z.enum(["bulletList", "orderedList"]),
    content: z.array(z.object({ type: z.literal("listItem"), content: blocks })).min(1)
  })
])

const document: z.ZodType<RichText> = z
  .object({ type: z.literal("doc"), content: blocks })
  .refine((body) => plainText(body).trim() !== "", "A comment needs some text.")

/**
 * Formatted comments: paragraphs, lists, quotes, links, and bold, italic or struck words, with mentions. The server
 * checks each against this, and drops anything else the browser sent with it.
 */
export const richText = defineFormat({
  name: "rich",
  schema: document,
  sanitize: trimmed,
  toText: plainText,
  mentions: mentionedIn
})
