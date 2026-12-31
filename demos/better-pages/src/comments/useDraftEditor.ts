import { Placeholder } from "@tiptap/extensions"
import { useEditor, useEditorState, type Editor } from "@tiptap/react"
import { StarterKit } from "@tiptap/starter-kit"
import { useState } from "react"
import { firstNameOf } from "../people/person"
import { useSpace } from "../spaces/useSpace"
import { draftOf, textIn } from "./draftText"
import { Mention } from "./mentionNode"

interface DraftOptions {
  /** What it's for, for people who can't see it. */
  label: string
  placeholder: string
  /** The comment it starts with, to change one. */
  initial: string
  startsFocused: boolean
}

/** An editor for a comment: words and the people they mention. `null` until the browser has one. */
export function useDraftEditor({ label, placeholder, initial, startsFocused }: DraftOptions): Editor | null {
  const { people } = useSpace()
  // The editor keeps the first options it gets. Whoever joins later has to be mentioned by the next one.
  const [extensions] = useState(() => [
    StarterKit.configure({
      blockquote: false,
      bold: false,
      bulletList: false,
      code: false,
      codeBlock: false,
      dropcursor: false,
      gapcursor: false,
      heading: false,
      horizontalRule: false,
      italic: false,
      link: false,
      listItem: false,
      listKeymap: false,
      orderedList: false,
      strike: false,
      trailingNode: false,
      underline: false
    }),
    Mention.configure({
      nameOf: (userId) => firstNameOf(people.find(({ id }) => id === userId) ?? { name: null })
    }),
    Placeholder.configure({ placeholder })
  ])
  return useEditor({
    extensions,
    content: initial ? draftOf(initial) : null,
    autofocus: startsFocused ? "end" : false,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    // A press on its first line would leave the form's buttons under the edge of the panel.
    onFocus: ({ editor }) => editor.view.dom.closest("form")?.scrollIntoView({ block: "nearest" }),
    editorProps: {
      attributes: { class: "draft-text", role: "textbox", "aria-multiline": "true", "aria-label": label }
    }
  })
}

/** Whether nothing has been written. */
export const useIsEmpty = (editor: Editor | null) =>
  useEditorState({ editor, selector: ({ editor: now }) => !now || textIn(now.state.doc) === "" }) ?? true
