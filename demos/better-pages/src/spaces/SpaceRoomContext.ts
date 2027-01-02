import { createContext } from "react"
import type { SpaceRoomTypes } from "../appTypes"
import type { Member } from "../people/useRoom"

export interface SpaceRoom {
  /** Everyone else who has the space open. */
  others: readonly Member<SpaceRoomTypes["metadata"]>[]
  /** Shares where the viewer is in the space. */
  share(changes: Partial<SpaceRoomTypes["metadata"]>): void
  /** Tells everyone else that the viewer changed something their lists show. */
  announce(): void
}

export const SpaceRoomContext = createContext<SpaceRoom>({
  others: [],
  share: () => undefined,
  announce: () => undefined
})
