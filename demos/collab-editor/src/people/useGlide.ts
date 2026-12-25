import { createGlide, type Glide, type GlideStop } from "@better-apps/presence/react"
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"

/**
 * Moves an element smoothly to each new place, by when its owner was there and not when the news came. The styles read
 * where it is from `--x` and `--y`, so everything inside it moves as one.
 */
export function useGlide<Moved extends HTMLElement>({ x, y, at, since }: GlideStop): RefObject<Moved | null> {
  const element = useRef<Moved>(null)
  const glide = useRef<Glide>(null)
  useLayoutEffect(() => {
    glide.current ??= createGlide((point) => {
      element.current?.style.setProperty("--x", `${point.x}px`)
      element.current?.style.setProperty("--y", `${point.y}px`)
    })
    glide.current.to({ x, y, at, since })
  }, [x, y, at, since])
  useEffect(
    () => () => {
      glide.current?.stop()
      glide.current = null
    },
    []
  )
  return element
}
