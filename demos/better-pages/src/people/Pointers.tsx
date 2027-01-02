import { elementAnchorFor, resolveAnchor, onLayoutChange } from "@better-apps/anchors/dom"
import { useCollaboration } from "@better-apps/collaboration/react"
import { useEffect, useState, type RefObject } from "react"
import { pageActivity } from "../roomRules"
import { pageSubject } from "../subjects"
import { Pointer } from "./Pointer"
import { useRoom } from "./useRoom"

interface PointersProps {
  pageId: string
  surface: RefObject<HTMLElement | null>
}
export function Pointers({ pageId, surface }: PointersProps) {
  const room = useRoom(pageSubject(pageId))
  const state = useCollaboration(room)
  const [, layout] = useState(0)
  useEffect(() => {
    const element = surface.current
    if (!element) {
      return
    }
    const stop = onLayoutChange(element, () => layout((i) => i + 1))
    let since = 0,
      last = -Infinity
    function move(e: PointerEvent) {
      if (!element || e.pointerType !== "mouse" || e.buttons || !room.snapshot().canPublish) {
        return
      }
      if (!(e.target instanceof Element) || !element.contains(e.target)) {
        return
      }
      const { selector, offset, viewport } = elementAnchorFor(e.target, element, e)
      if (!offset || !viewport || new TextEncoder().encode(selector).length > 1024) {
        return
      }
      const at = performance.now()
      if (at - last > 120) {
        since = at
      }
      last = at
      room.move({ ...offset, ...viewport, target: selector, at, since })
    }
    function leave() {
      if (room.snapshot().canPublish) {
        room.move(null)
      }
    }
    element.addEventListener("pointermove", move)
    element.addEventListener("pointerleave", leave)
    return () => {
      stop()
      element.removeEventListener("pointermove", move)
      element.removeEventListener("pointerleave", leave)
    }
  }, [surface, room])
  return (
    <div className="pointers" aria-hidden="true">
      {state.visibleOthers.map(({ person, name, cursor }) => {
        const current = state.others.find((p) => p.person === person)
        if (!cursor || (current && !pageActivity.safeParse(current.state.metadata).data?.isPointing)) {
          return null
        }
        if (!surface.current) {
          return null
        }
        const { target, x, y, width, height } = cursor
        const spot = resolveAnchor(
          {
            anchor: {
              kind: "element",
              version: null,
              value: { selector: target, offset: { x, y }, viewport: { width, height } }
            }
          },
          surface.current
        )
        if (!spot || spot.status === "detached") {
          return null
        }
        return <Pointer key={person} person={{ userId: person, name }} {...cursor} x={spot.x} y={spot.y} />
      })}
    </div>
  )
}
