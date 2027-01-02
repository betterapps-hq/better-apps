import { smoothCursor, type Cursor } from "@better-apps/collaboration/client"
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"

type GlideStop = Pick<Cursor, "x" | "y" | "at" | "since">

/**
 * Moves an element smoothly to each new place, by when its owner was there and not when the news came. The styles read
 * where it is from `--x` and `--y`, so everything inside it moves as one.
 */
export function useGlide<Moved extends HTMLElement>({ x, y, at, since }: GlideStop): RefObject<Moved | null> {
  const element = useRef<Moved>(null)
  const glide = useRef<ReturnType<typeof smoothCursor>>(null)
  useLayoutEffect(() => {
    glide.current ??= smoothCursor((point) => {
      if (!point) {
        return
      }
      element.current?.style.setProperty("--x", `${point.x}px`)
      element.current?.style.setProperty("--y", `${point.y}px`)
    })
    glide.current({ x, y, at, since, target: "page", width: 1, height: 1 })
  }, [x, y, at, since])
  useEffect(
    () => () => {
      glide.current?.(null)
      glide.current = null
    },
    []
  )
  return element
}
