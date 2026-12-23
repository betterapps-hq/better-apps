// React bindings for anchors, with no UI: apps draw their own pins.
import { useEffect, useMemo, useState, type RefObject } from "react"
import { onLayoutChange, resolveAnchor, type Anchored, type AnchorResolution } from "./dom.js"

function isSame(a: AnchorResolution | null, b: AnchorResolution | null): boolean {
  if (!a || !b || a.status === "detached" || b.status === "detached") {
    return a?.status === b?.status
  }
  return a.status === b.status && a.element === b.element && a.x === b.x && a.y === b.y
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
  const anchorKey = anchored ? JSON.stringify([anchored.anchorKind, anchored.anchor, anchored.anchorVersion]) : ""
  const current = useMemo(
    () => (anchorKey === "" ? undefined : (JSON.parse(anchorKey) as [string | null, unknown, string | null])),
    [anchorKey]
  )
  useEffect(() => {
    const element = root.current
    if (!current || !element) {
      return undefined
    }
    const [anchorKind, anchor, anchorVersion] = current
    return onLayoutChange(element, () => {
      const next = resolveAnchor({ anchorKind, anchor, anchorVersion }, element, version)
      setResolution((previous) => (isSame(previous, next) ? previous : next))
    })
  }, [current, root, version])
  return current ? resolution : null
}
