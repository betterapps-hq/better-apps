import type { Editor } from "@tiptap/react"
import { ChevronDown, Type } from "lucide-react"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { blockKinds, type BlockKind } from "./blocks"

interface BlockKindMenuProps {
  editor: Editor
  current: BlockKind
}

/** Says what kind of block the caret is in, and turns it into another. */
export function BlockKindMenu({ editor, current }: BlockKindMenuProps) {
  const [isOpen, setIsOpen] = useState(false)
  const whole = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const items = () => [...(whole.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])]

  useEffect(() => {
    if (!isOpen) {
      return undefined
    }
    items()
      .find((item) => item.ariaChecked === "true")
      ?.focus()
    const closeOutside = ({ target }: PointerEvent) => {
      if (!whole.current?.contains(target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener("pointerdown", closeOutside)
    return () => document.removeEventListener("pointerdown", closeOutside)
  }, [isOpen])

  const move = (event: KeyboardEvent) => {
    const all = items()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (next !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      all.at(next % all.length)?.focus()
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.stopPropagation()
      setIsOpen(false)
      button.current?.focus()
    }
  }

  return (
    <div ref={whole} className="block-kind">
      <button
        ref={button}
        type="button"
        className="format-button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Block: ${current.label}`}
        onClick={() => setIsOpen(!isOpen)}
      >
        <Type className="on-phone" size={21} aria-hidden />
        <span className="on-desktop">{current.label}</span>
        <ChevronDown className="on-desktop" size={15} aria-hidden />
      </button>
      {isOpen && (
        <div className="menu" role="menu" aria-label="Block" tabIndex={-1} onKeyDown={move}>
          {blockKinds.map((kind) => (
            <button
              key={kind.name}
              type="button"
              className="menu-item"
              role="menuitemradio"
              aria-checked={kind.name === current.name}
              onClick={() => {
                setIsOpen(false)
                kind.apply(editor.chain().focus()).run()
              }}
            >
              <kind.icon size={20} aria-hidden />
              {kind.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
