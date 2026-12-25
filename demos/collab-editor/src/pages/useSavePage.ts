import { useRouter } from "@tanstack/react-router"
import { useEffect, useEffectEvent, useRef } from "react"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { savePage } from "./pages.functions"

/** Milliseconds between two updates of the lists while someone writes. */
const waitMs = 2500

/**
 * Keeps the lists' copy of a page's title and words up to date. Call what it returns after each change the viewer
 * makes, and once the room has it: the copy is taken from the room, which gets what's written offline only later.
 */
export function useSavePage(pageId: string): () => void {
  const router = useRouter()
  const { announce } = useSpaceRoom()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const isLeft = useRef(false)

  async function save() {
    timer.current = undefined
    try {
      await savePage({ data: { pageId } })
      announce()
      if (isLeft.current) {
        // The screen that followed loaded its lists before this.
        await router.invalidate()
      }
    } catch (error) {
      // The next change tries again, and so does the room's next confirmation.
      console.error(error)
    }
  }

  /** Saves what's waiting right away. */
  const flush = useEffectEvent(() => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      void save()
    }
  })

  useEffect(() => {
    const leave = () => flush()
    isLeft.current = false
    window.addEventListener("pagehide", leave)
    return () => {
      window.removeEventListener("pagehide", leave)
      isLeft.current = true
      leave()
    }
  }, [])

  return () => {
    timer.current ??= setTimeout(() => void save(), waitMs)
  }
}
