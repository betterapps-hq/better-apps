// Gives each block of the letter an id that's the same on every page, so someone's mouse is drawn over the paragraph it's
// on, wherever that is on another page.
import { Extension } from "@tiptap/core"
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import type { XmlFragment } from "yjs"

const key = new PluginKey<readonly string[]>("blockIds")

/** Yjs numbers whatever anyone adds, and every copy of the letter has the same numbers. */
const idsIn = (fragment: XmlFragment) =>
  fragment.toArray().map(({ _item: item }) => (item ? `block-${item.id.client}-${item.id.clock}` : ""))

function decorate(state: EditorState): DecorationSet {
  const ids = key.getState(state) ?? []
  const blocks: Decoration[] = []
  state.doc.forEach((node, start, index) => {
    const id = ids[index]
    if (id) {
      blocks.push(Decoration.node(start, start + node.nodeSize, { id }))
    }
  })
  return DecorationSet.create(state.doc, blocks)
}

export const BlockIds = Extension.create<{ fragment: XmlFragment }>({
  name: "blockIds",
  addProseMirrorPlugins() {
    const { fragment } = this.options
    return [
      new Plugin<readonly string[]>({
        key,
        state: {
          init: () => idsIn(fragment),
          apply: (transaction, ids) => (transaction.getMeta(key) as readonly string[] | undefined) ?? ids
        },
        props: { decorations: decorate },
        view: () => ({
          // The shared text has a new block only after the editor does, so the ids follow it.
          update(view) {
            queueMicrotask(() => {
              const ids = idsIn(fragment)
              if (!view.isDestroyed && ids.join() !== key.getState(view.state)?.join()) {
                view.dispatch(view.state.tr.setMeta(key, ids).setMeta("addToHistory", false))
              }
            })
          }
        })
      })
    ]
  }
})
