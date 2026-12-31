import { TaskItem } from "@tiptap/extension-list"

/** A to-do. Whoever only reads the page can't check it, or reach its box with Tab. */
export const Todo = TaskItem.extend({
  addNodeView() {
    const draw = this.parent?.()
    if (!draw) {
      return null
    }
    return (props) => {
      const view = draw(props)
      const box = view.dom instanceof Element ? view.dom.querySelector("input") : null
      if (box) {
        box.disabled = !props.editor.isEditable
      }
      return view
    }
  }
}).configure({
  nested: true,
  a11y: { checkboxLabel: (item) => `Done: ${item.textContent || "empty to-do"}` }
})
