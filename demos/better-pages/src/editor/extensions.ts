import { Node, type Extensions } from "@tiptap/core"
import { Collaboration } from "@tiptap/extension-collaboration"
import { TaskList } from "@tiptap/extension-list"
import { Placeholder } from "@tiptap/extensions"
import { StarterKit } from "@tiptap/starter-kit"
import type { Doc } from "yjs"
import { CommentMarks } from "../comments/commentMarks"
import { textField } from "../text/protocol"
import { BlockIds } from "./blockIds"
import { FreshInk } from "./freshInk"
import { Title } from "./title"
import { Todo } from "./todo"

const Page = Node.create({ name: "doc", topNode: true, content: "title block+" })

/** What the editor can do with a page, on this tab's copy of it. */
export function extensionsFor(doc: Doc): Extensions {
  const fragment = doc.getXmlFragment(textField)
  return [
    Page,
    Title,
    StarterKit.configure({
      document: false,
      heading: { levels: [2] },
      link: { openOnClick: false, defaultProtocol: "https" },
      underline: false,
      // Each tab would add its own last line, and everyone would get all of them.
      trailingNode: false,
      // Undoing has to leave what others wrote, which Collaboration does.
      undoRedo: false
    }),
    TaskList,
    Todo,
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === "title" ? "Title" : "Write, or type / for blocks")
    }),
    Collaboration.configure({ fragment }),
    BlockIds.configure({ fragment }),
    FreshInk.configure({ doc }),
    CommentMarks
  ]
}
