// React bindings for anchors, with no UI: apps draw their own pins.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from "react"
import { onLayoutChange, resolveAnchor, type Anchored, type AnchorResolution } from "./dom.js"
import type { Anchor } from "./index.js"

function isSame(a: AnchorResolution | null, b: AnchorResolution | null): boolean {
  if (!a || !b || a.status === "detached" || b.status === "detached") {
    return a?.status === b?.status
  }
  return a.status === b.status && a.element === b.element && a.x === b.x && a.y === b.y
}

/**
 * The element a ref holds now, or `null` without one. The component renders again when the element mounts later, such as
 * once a part of the page has loaded, or when another takes its place. It stops looking while `isOn` is `false`.
 */
export function useElement<Type extends Element>(ref: RefObject<Type | null>, isOn = true): Type | null {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!isOn || typeof MutationObserver === "undefined") {
        return () => undefined
      }
      const observer = new MutationObserver(listener)
      observer.observe(document, { childList: true, subtree: true })
      return () => observer.disconnect()
    },
    [isOn]
  )
  return useSyncExternalStore(
    subscribe,
    () => ref.current,
    () => null
  )
}

/**
 * Where an anchored record, such as a comment thread, sits inside `root`, kept current as the page resizes, scrolls or
 * changes. `version` is the content version on screen; a different one marks the anchor `outdated`. The component
 * renders again only when the position does change, so something else moving on the page costs it nothing.
 */
export function useAnchorPosition(
  anchored: Anchored | undefined,
  root: RefObject<Element | null>,
  version?: string | null
): AnchorResolution | null {
  const [resolution, setResolution] = useState<AnchorResolution | null>(null)
  const anchorKey = JSON.stringify(anchored?.anchor ?? null)
  const anchor = useMemo(() => JSON.parse(anchorKey) as Anchor | null, [anchorKey])
  const element = useElement(root, anchor !== null)
  useEffect(() => {
    if (!anchor || !element) {
      return undefined
    }
    return onLayoutChange(element, () => {
      const next = resolveAnchor({ anchor }, element, version)
      setResolution((previous) => (isSame(previous, next) ? previous : next))
    })
  }, [anchor, element, version])
  return anchor && element ? resolution : null
}
