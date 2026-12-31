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

  async function save() {
    timer.current = undefined
    try {
      await savePage({ data: { pageId } })
      announce()
      // The viewer's own lists and search too, wherever they are by now.
      await router.invalidate()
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
    window.addEventListener("pagehide", leave)
    return () => {
      window.removeEventListener("pagehide", leave)
      leave()
    }
  }, [])

  return () => {
    timer.current ??= setTimeout(() => void save(), waitMs)
  }
}
