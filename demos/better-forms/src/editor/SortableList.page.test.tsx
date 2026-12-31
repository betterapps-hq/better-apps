import { render } from "@testing-library/react"
import { expect, it, vi } from "vite-plus/test"
import { SortableList } from "./SortableList"

interface DragEnd {
  canceled: boolean
  operation: { source: { id: string; initialIndex: number; index: number } | null }
}

let drop: (event: DragEnd) => void

// A drag needs a browser that lays pages out. The editor's stories do a real one.
vi.mock("@dnd-kit/react", () => ({
  PointerSensor: class {},
  DragDropProvider: ({ children, onDragEnd }: { children: React.ReactNode; onDragEnd: typeof drop }) => {
    drop = onDragEnd
    return children
  }
}))
vi.mock("@dnd-kit/react/sortable", () => ({ isSortable: (source: unknown) => source !== null }))

it("moves a row where it’s dropped", () => {
  const onMove = vi.fn<(id: string, to: number) => void>()
  render(
    <SortableList label="Questions" className="rows" onMove={onMove}>
      <li>Your name</li>
    </SortableList>
  )
  drop({ canceled: false, operation: { source: { id: "q_name", initialIndex: 0, index: 2 } } })
  expect(onMove.mock.calls).toEqual([["q_name", 2]])
  drop({ canceled: true, operation: { source: { id: "q_name", initialIndex: 0, index: 2 } } })
  drop({ canceled: false, operation: { source: { id: "q_name", initialIndex: 1, index: 1 } } })
  drop({ canceled: false, operation: { source: null } })
  expect(onMove).toHaveBeenCalledTimes(1)
})
