import { use } from "react"
import { SpaceRoomContext } from "./SpaceRoomContext"

/** Who else has the space open, and where they are in it. */
export const useSpaceRoom = () => use(SpaceRoomContext)
