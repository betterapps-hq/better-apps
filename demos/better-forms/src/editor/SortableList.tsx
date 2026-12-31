import { Accessibility } from "@dnd-kit/dom"
import { DragDropProvider, PointerSensor } from "@dnd-kit/react"
import { isSortable } from "@dnd-kit/react/sortable"
import type { ReactNode } from "react"

interface SortableListProps {
  label: string
  className: string
  /** Puts the row with this id at another place. */
  onMove: (id: string, to: number) => void
  children: ReactNode
}

/** A list whose rows can be dragged to another place. */
export function SortableList({ label, className, onMove, children }: SortableListProps) {
  return (
    <DragDropProvider
      sensors={[PointerSensor]}
      // Each handle says how to move its row, and the arrow keys do it without picking it up first.
      plugins={(defaults) => defaults.filter((plugin) => plugin !== Accessibility)}
      onDragEnd={({ canceled, operation: { source } }) => {
        if (!canceled && isSortable(source) && source.initialIndex !== source.index) {
          onMove(String(source.id), source.index)
        }
      }}
    >
      <ol className={className} aria-label={label}>
        {children}
      </ol>
    </DragDropProvider>
  )
}
