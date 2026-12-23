// The kinds of block a letter can have, for the "/" menu and the toolbar.
import type { ChainedCommands, Editor } from "@tiptap/react"
import { Code, Heading, ListChecks, ListOrdered, Minus, Quote, Type, type LucideIcon } from "lucide-react"

export interface BlockKind {
  /** What the editor calls it. */
  name: string
  label: string
  icon: LucideIcon
  /** Turns the block the caret is in into this kind. */
  apply(chain: ChainedCommands): ChainedCommands
}

export const plainText: BlockKind = {
  name: "paragraph",
  label: "Text",
  icon: Type,
  apply: (chain) => chain.clearNodes()
}

const divider: BlockKind = {
  name: "horizontalRule",
  label: "Divider",
  icon: Minus,
  apply: (chain) => chain.setHorizontalRule()
}

/** The kinds that hold words. */
const textKinds: readonly BlockKind[] = [
  {
    name: "heading",
    label: "Heading",
    icon: Heading,
    apply: (chain) => chain.clearNodes().setNode("heading", { level: 2 })
  },
  {
    name: "taskList",
    label: "To-do list",
    icon: ListChecks,
    apply: (chain) => chain.clearNodes().toggleTaskList()
  },
  {
    name: "orderedList",
    label: "Numbered list",
    icon: ListOrdered,
    apply: (chain) => chain.clearNodes().toggleOrderedList()
  },
  { name: "blockquote", label: "Quote", icon: Quote, apply: (chain) => chain.clearNodes().setBlockquote() },
  { name: "codeBlock", label: "Code", icon: Code, apply: (chain) => chain.clearNodes().setCodeBlock() }
]

/** What a new block can be. */
export const newBlocks: readonly BlockKind[] = [...textKinds, divider]

/** What a block with words in it can turn into. */
export const blockKinds: readonly BlockKind[] = [plainText, ...textKinds]

export const kindAt = (editor: Editor): BlockKind => textKinds.find(({ name }) => editor.isActive(name)) ?? plainText
