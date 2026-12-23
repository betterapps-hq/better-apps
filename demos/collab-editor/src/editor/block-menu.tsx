import type { Editor } from "@tiptap/react"
import { useEffect, useId, useRef } from "react"
import type { BlockKind } from "./blocks"
import { useSlash } from "./use-slash"

interface BlockMenuProps {
  editor: Editor
}

/** What to put after a "/" on a new line. The caret stays in the letter, so the keys are read there. */
export function BlockMenu({ editor }: BlockMenuProps) {
  const id = useId()
  const { slash, options, active, choose, insert, dismiss } = useSlash(editor)
  const isOpen = slash !== null
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (isOpen) {
      menu.current?.scrollIntoView({ block: "nearest" })
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) {
      return undefined
    }
    const letter = editor.view.dom
    const keys: Readonly<Record<string, () => void>> = {
      ArrowDown: () => choose((active + 1) % options.length),
      ArrowUp: () => choose((active - 1 + options.length) % options.length),
      Enter: () => insert(options[active] as BlockKind),
      Escape: dismiss
    }
    const press = (event: KeyboardEvent) => {
      const act = event.isComposing ? undefined : keys[event.key]
      if (act) {
        event.preventDefault()
        event.stopImmediatePropagation()
        act()
      }
    }
    letter.setAttribute("aria-controls", id)
    letter.setAttribute("aria-activedescendant", `${id}-${active}`)
    letter.addEventListener("keydown", press, { capture: true })
    return () => {
      letter.removeAttribute("aria-controls")
      letter.removeAttribute("aria-activedescendant")
      letter.removeEventListener("keydown", press, { capture: true })
    }
  })

  if (!slash) {
    return null
  }
  const { x, y, height } = slash.spot
  return (
    <>
      {slash.filter === "" && (
        <span className="slash-hint" style={{ translate: `${x}px ${y}px`, lineHeight: `${height}px` }}>
          Choose a block, or type to filter
        </span>
      )}
      <div
        ref={menu}
        id={id}
        className="menu block-menu"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A select would take the caret out of the letter.
        role="listbox"
        aria-label="Blocks"
        style={{ top: y + height }}
      >
        {options.map((block, index) => (
          <button
            key={block.name}
            id={`${id}-${index}`}
            type="button"
            className="menu-item"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An option element only works in a select.
            role="option"
            aria-selected={index === active}
            tabIndex={-1}
            // Keeps the caret in the letter.
            onPointerDown={(event) => event.preventDefault()}
            onPointerMove={() => choose(index)}
            onClick={() => insert(block)}
          >
            <block.icon size={20} aria-hidden />
            {block.label}
          </button>
        ))}
      </div>
    </>
  )
}
