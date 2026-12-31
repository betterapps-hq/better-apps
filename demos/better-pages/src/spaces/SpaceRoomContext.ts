import type { Person } from "@better-apps/presence/react"
import { createContext } from "react"
import type { SpaceRoomTypes } from "../appTypes"

export interface SpaceRoom {
  /** Everyone else who has the space open. */
  others: readonly Person<SpaceRoomTypes["sharedMetadata"]>[]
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
