import type { Cursor } from "@better-apps/presence/react"
import type { PageRoomTypes } from "../appTypes"
import { styleOf } from "./inks"
import { firstNameOf } from "./person"
import { PointerArrow } from "./PointerArrow"
import { useGlide } from "./useGlide"
import { useInkOf } from "./useInkOf"

/** Someone's mouse cursor, with their name. */
export function Pointer({ person, x, y, at, since }: Cursor<PageRoomTypes>) {
  const inkOf = useInkOf()
  const element = useGlide<HTMLDivElement>({ x, y, at, since })
  return (
    <div ref={element} className="pointer" style={styleOf(inkOf(person.userId))}>
      <PointerArrow />
      <span>{firstNameOf(person)}</span>
    </div>
  )
}
