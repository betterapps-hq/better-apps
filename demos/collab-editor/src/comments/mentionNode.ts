import { Node } from "@tiptap/core"

interface MentionOptions {
  /** What to call someone. */
  nameOf(userId: string): string
}

/** Someone mentioned in a comment that's being written. It shows their name, and only their id is posted. */
export const Mention = Node.create<MentionOptions>({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addOptions: () => ({ nameOf: () => "Someone" }),
  addAttributes: () => ({
    id: {
      parseHTML: (element: HTMLElement) => element.dataset.mention,
      renderHTML: ({ id }: { id: string }) => ({ "data-mention": id })
    }
  }),
  parseHTML: () => [{ tag: "span[data-mention]" }],
  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      { ...HTMLAttributes, class: "mention" },
      `@${this.options.nameOf((node.attrs as { id: string }).id)}`
    ]
  }
})
