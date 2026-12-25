import { useRouter } from "@tanstack/react-router"
import { useEffect, useEffectEvent, useRef } from "react"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { savePage } from "./pages.functions"

/** Milliseconds between two updates of the lists while someone writes. */
const waitMs = 2500

/**
 * Keeps the lists' copy of a page's title and words up to date. Call what it returns after each change the viewer
 * makes. The page itself is saved by its room.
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
    } catch (error) {
      // The next change tries again.
      console.error(error)
    }
  }

  /** Saves what's waiting right away. */
  const flush = useEffectEvent(async () => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      await save()
      // The screen that follows loaded its lists before this.
      await router.invalidate()
    }
  })

  useEffect(() => {
    const leave = () => void flush()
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
