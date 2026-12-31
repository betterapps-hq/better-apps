import type { CommentOf } from "@better-apps/comments/react"
import { Fragment, type ReactNode } from "react"
import type { CommentTypes } from "./app-types"
import { fromText, hrefOf, plainText, type Block, type Inline, type NameOf, type RichText } from "./rich-text"

export type CommentRecord = CommentOf<CommentTypes>

/**
 * What a comment says. Those written by code, such as the reasons for an approval's answer, only have text, and so do
 * others' comments for a visitor with a link.
 */
export const bodyOf = ({ body, text }: CommentRecord): RichText => body ?? fromText(text)

/** What a comment says as plain text, with the names of the people it mentions. */
export const textOf = (comment: CommentRecord, nameOf: NameOf): string => plainText(bodyOf(comment), nameOf)

const looks = { bold: "strong", italic: "em", strike: "s" } as const

function Words({ node, nameOf }: { node: Inline; nameOf: NameOf }): ReactNode {
  if (node.type === "hardBreak") {
    return <br />
  }
  if (node.type === "mention") {
    return <span className="mention">@{nameOf(node.attrs.id) ?? "Former user"}</span>
  }
  const href = hrefOf(node)
  const words = (node.marks ?? []).reduce<ReactNode>((inside, mark) => {
    if (mark.type === "link") {
      return inside
    }
    const Look = looks[mark.type]
    return <Look>{inside}</Look>
  }, node.text)
  return href ? (
    <a href={href} target="_blank" rel="noreferrer nofollow">
      {words}
    </a>
  ) : (
    words
  )
}

function Blocks({ blocks, nameOf }: { blocks: readonly Block[]; nameOf: NameOf }) {
  // A comment's parts have no ids and are only ever replaced together, so their places are their keys.
  return blocks.map((block, index) => {
    const key = `${block.type}-${index}`
    if (block.type === "paragraph") {
      const words = (block.content ?? []).map((node, at) => (
        <Fragment key={`${node.type}-${at}`}>
          <Words node={node} nameOf={nameOf} />
        </Fragment>
      ))
      // An empty line still takes up a line.
      return <p key={key}>{words.length > 0 ? words : <br />}</p>
    }
    if (block.type === "blockquote") {
      return (
        <blockquote key={key}>
          <Blocks blocks={block.content} nameOf={nameOf} />
        </blockquote>
      )
    }
    const List = block.type === "orderedList" ? "ol" : "ul"
    return (
      <List key={key}>
        {block.content.map((item, at) => (
          <li key={`item-${at}`}>
            <Blocks blocks={item.content} nameOf={nameOf} />
          </li>
        ))}
      </List>
    )
  })
}

/** What a comment says, as it was formatted. */
export function CommentBody({ comment, nameOf }: { comment: CommentRecord; nameOf: NameOf }) {
  return (
    <div className="comment-body">
      <Blocks blocks={bodyOf(comment).content} nameOf={nameOf} />
    </div>
  )
}
