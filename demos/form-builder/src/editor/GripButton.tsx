import { GripVerticalIcon } from "lucide-react"
import { useState, type KeyboardEvent } from "react"

interface GripButtonProps {
  handleRef: (element: Element | null) => void
  name: string
  at: number
  of: number
  onMove: (to: number) => void
}

const steps: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 }

/** Moves a row up or down: by dragging it, or with the arrow keys. */
export function GripButton({ handleRef, name, at, of, onMove }: GripButtonProps) {
  const [moved, setMoved] = useState("")

  function handleKeyDown(event: KeyboardEvent) {
    const step = steps[event.key]
    if (!step) {
      return
    }
    event.preventDefault()
    const to = at + step
    if (to >= 0 && to < of) {
      onMove(to)
      setMoved(`Now ${to + 1} of ${of}`)
    }
  }

  return (
    <button
      ref={handleRef}
      type="button"
      className="grip"
      aria-label={`Move ${name}, ${at + 1} of ${of}, with the arrow keys`}
      onKeyDown={handleKeyDown}
    >
      <GripVerticalIcon />
      <span className="visually-hidden" aria-live="polite">
        {moved}
      </span>
    </button>
  )
}
