import { Node, type Extensions } from "@tiptap/core"
import { Collaboration } from "@tiptap/extension-collaboration"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import { Placeholder } from "@tiptap/extensions"
import { StarterKit } from "@tiptap/starter-kit"
import type { Doc } from "yjs"
import { textField } from "../text/protocol"
import { BlockIds } from "./block-ids"
import { FreshInk } from "./fresh-ink"
import { Title } from "./title"

const Letter = Node.create({ name: "doc", topNode: true, content: "title block+" })

/** What the editor can do with a letter, on this page's copy of it. */
export function extensionsFor(doc: Doc): Extensions {
  const fragment = doc.getXmlFragment(textField)
  return [
    Letter,
    Title,
    StarterKit.configure({
      document: false,
      heading: { levels: [2] },
      link: { openOnClick: false, defaultProtocol: "https" },
      underline: false,
      // Each page would add its own last line, and everyone would get all of them.
      trailingNode: false,
      // Undoing has to leave what others wrote, which Collaboration does.
      undoRedo: false
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      a11y: { checkboxLabel: (item) => `Done: ${item.textContent || "empty to-do"}` }
    }),
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === "title" ? "Title" : "Write, or type / for blocks")
    }),
    Collaboration.configure({ fragment }),
    BlockIds.configure({ fragment }),
    FreshInk.configure({ doc })
  ]
}
