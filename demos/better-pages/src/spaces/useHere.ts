import { useSpace } from "./useSpace"
import { useSpaceRoom } from "./useSpaceRoom"

/** Everyone who has the space open, the viewer first. */
export function useHere() {
  const { viewer } = useSpace()
  const { others } = useSpaceRoom()
  return [{ userId: viewer.id, name: viewer.name, status: "present" as const }, ...others]
}
