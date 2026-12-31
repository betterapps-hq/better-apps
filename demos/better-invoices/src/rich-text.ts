import { mentionToken } from "@better-apps/mentions"

/** How some of a comment's words look, or where they link to. */
export type Mark =
  | { type: "bold" | "italic" | "strike" }
  | {
      type: "link"
      attrs: { href: string }
    }

/** What's in a line of a comment. The names people are mentioned by come from their accounts, so only ids are kept. */
export type Inline =
  | { type: "text"; text: string; marks?: Mark[] | undefined }
  | { type: "mention"; attrs: { id: string } }
  | { type: "hardBreak" }

export interface ListItem {
  type: "listItem"
  content: Block[]
}

export type Block =
  | { type: "paragraph"; content?: Inline[] | undefined }
  | { type: "blockquote"; content: Block[] }
  | { type: "bulletList" | "orderedList"; content: ListItem[] }

/** A formatted comment, as the editor writes it. */
export interface RichText {
  type: "doc"
  content: Block[]
}

export type NameOf = (userId: string) => string | undefined

const isBlank = (block: Block | undefined) =>
  block?.type === "paragraph" &&
  (block.content ?? []).every((node) => node.type === "hardBreak" || (node.type === "text" && node.text.trim() === ""))

/** The same comment without the empty lines around it. */
export function trimmed(body: RichText): RichText {
  const start = body.content.findIndex((block) => !isBlank(block))
  const end = body.content.findLastIndex((block) => !isBlank(block))
  return { ...body, content: start === -1 ? [] : body.content.slice(start, end + 1) }
}

/** Where some words link to, if they do. */
export const hrefOf = (node: Inline | undefined) =>
  node?.type === "text" ? node.marks?.find((mark) => mark.type === "link")?.attrs.href : undefined

/** An address as people write it, without its beginning. */
const shortAddress = (href: string) => href.replace(/^(?:https?:\/\/|mailto:)/, "").replace(/\/$/, "")

/** Without names, mentions stay tokens, and what only looks like one is escaped. */
function inlineText(content: readonly Inline[], names: NameOf | undefined) {
  return content
    .map((node, index) => {
      if (node.type === "hardBreak") {
        return "\n"
      }
      if (node.type === "mention") {
        return names ? `@${names(node.attrs.id) ?? "Former user"}` : mentionToken(node.attrs.id)
      }
      const text = names ? node.text : node.text.replaceAll("@[", "\\@[")
      const href = hrefOf(node)
      const isLinkEnd = href !== undefined && hrefOf(content[index + 1]) !== href
      return isLinkEnd && shortAddress(href) !== shortAddress(node.text) ? `${text} (${href})` : text
    })
    .join("")
}

/** Puts something before a block's first line, and as much space before the rest. */
const hanging = (start: string, text: string) => start + text.replaceAll("\n", `\n${" ".repeat(start.length)}`)

function blockText(block: Block, names: NameOf | undefined): string {
  switch (block.type) {
    case "paragraph":
      return inlineText(block.content ?? [], names)
    case "blockquote":
      return blocksText(block.content, names).replace(/^/gm, "> ")
    default:
      return block.content
        .map((item, index) =>
          hanging(block.type === "orderedList" ? `${index + 1}. ` : "- ", blocksText(item.content, names))
        )
        .join("\n")
  }
}

const blocksText = (blocks: readonly Block[], names: NameOf | undefined): string =>
  blocks.map((block) => blockText(block, names)).join("\n")

/** A comment as plain text. Without `names`, mentions stay tokens. */
export const plainText = (body: RichText, names?: NameOf) => blocksText(body.content, names)

/** What a comment says as the server takes it: its plain text, which names who it mentions, and how it was formatted. */
export const contentOf = (body: RichText) => ({ text: plainText(body), body })

const mentionsIn = (blocks: readonly Block[]): string[] =>
  blocks.flatMap((block) =>
    block.type === "paragraph"
      ? (block.content ?? []).flatMap((node) => (node.type === "mention" ? [node.attrs.id] : []))
      : block.content.flatMap((part) => mentionsIn(part.type === "listItem" ? part.content : [part]))
  )

/** The ids of the users a comment mentions, each once, in order. */
export const mentionedIn = (body: RichText) => [...new Set(mentionsIn(body.content))]

const tokens = /\\@\[|@\[user:([^\]\s]{1,255})\]/g

/** A line of plain text with mention tokens, in parts. */
export function inlineOf(line: string): Inline[] {
  const parts: Inline[] = []
  const add = (text: string) => text && parts.push({ type: "text", text })
  let last = 0
  for (const match of line.matchAll(tokens)) {
    const [token, userId] = match
    add(line.slice(last, match.index))
    if (userId === undefined) {
      add("@[")
    } else {
      parts.push({ type: "mention", attrs: { id: userId } })
    }
    last = match.index + token.length
  }
  add(line.slice(last))
  return parts
}

/** Plain text with mention tokens as a formatted comment, one paragraph a line. */
export const fromText = (text: string): RichText => ({
  type: "doc",
  content: text.split("\n").map((line) => ({ type: "paragraph", content: inlineOf(line) }))
})
