// What only the browser can tell: when someone last used this tab, and since when it's hidden.

/** When someone last used this tab, and whether they can see it. */
export interface Activity {
  /** Calls back when someone uses the tab, with `true`, and when it's hidden or shown, with `false`. */
  subscribe(listener: (used: boolean) => void): () => void
  usedAt(): number
  hiddenSince(): number | null
  /** Whether this tab has the keyboard now. */
  hasFocus(): boolean
}

const inputs = ["pointerdown", "keydown", "wheel", "touchstart"] as const

/** Watches this tab while someone listens. Outside a browser, it's always in use. */
export function createActivity(): Activity {
  const listeners = new Set<(used: boolean) => void>()
  let usedAt = Date.now()
  let hiddenSince: number | null = null
  let mouse = ""

  const tell = (used: boolean) => {
    for (const listener of Array.from(listeners)) {
      listener(used)
    }
  }
  const noteUse = () => {
    usedAt = Date.now()
    tell(true)
  }
  // Browsers also report a move when the page moves under a mouse that's still, which isn't someone using it.
  const move = ({ screenX, screenY }: PointerEvent) => {
    const at = `${screenX},${screenY}`
    if (at !== mouse) {
      mouse = at
      noteUse()
    }
  }
  const look = () => {
    hiddenSince = document.hidden ? (hiddenSince ?? Date.now()) : null
    tell(false)
  }
  const start = () => {
    usedAt = Date.now()
    hiddenSince = document.hidden ? Date.now() : null
    for (const type of inputs) {
      window.addEventListener(type, noteUse, { capture: true, passive: true })
    }
    window.addEventListener("pointermove", move, { capture: true, passive: true })
    // Without `capture`, since that would also hear about every field the app focuses.
    window.addEventListener("focus", noteUse)
    document.addEventListener("visibilitychange", look)
  }
  const stop = () => {
    for (const type of inputs) {
      window.removeEventListener(type, noteUse, { capture: true })
    }
    window.removeEventListener("pointermove", move, { capture: true })
    window.removeEventListener("focus", noteUse)
    document.removeEventListener("visibilitychange", look)
  }

  return {
    subscribe(listener) {
      const isBrowser = typeof window !== "undefined" && typeof document !== "undefined"
      if (isBrowser && listeners.size === 0) {
        start()
      }
      listeners.add(listener)
      return () => {
        if (listeners.delete(listener) && isBrowser && listeners.size === 0) {
          stop()
        }
      }
    },
    usedAt: () => usedAt,
    hiddenSince: () => hiddenSince,
    hasFocus: () => typeof document !== "undefined" && document.hasFocus()
  }
}
