import { mergeAttributes, Node } from "@tiptap/core"

/** The letter's name, its first line. The schema keeps exactly one, so nobody can delete it for everyone else. */
export const Title = Node.create({
  name: "title",
  content: "inline*",
  marks: "",
  defining: true,
  parseHTML: () => [{ tag: "h1" }],
  renderHTML: ({ HTMLAttributes }) => ["h1", mergeAttributes(HTMLAttributes), 0]
})
