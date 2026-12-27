import { useState, useSyncExternalStore } from "react"

const query = "(max-width: 40rem)"

function subscribe(listener: () => void) {
  const media = window.matchMedia(query)
  media.addEventListener("change", listener)
  return () => media.removeEventListener("change", listener)
}

/** Whether the page is as narrow as a phone, as in `styles/`. */
export const useIsPhone = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false
  )

/** Whether the browser has taken over from the server, which doesn't know how wide the page is. */
const useIsInBrowser = () =>
  useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  )

/**
 * `useIsPhone`, for something that opens another way on a phone. While it's open it stays what it was when it opened. A
 * phone that's turned, or a window that's resized, would otherwise start it over, without what was being written in it.
 */
export function useOpenedOnPhone(isOpen: boolean): boolean {
  const isPhone = useIsPhone()
  const isInBrowser = useIsInBrowser()
  const [before, setBefore] = useState<boolean | null>(null)
  const opened = isOpen && isInBrowser ? (before ?? isPhone) : null
  if (opened !== before) {
    setBefore(opened)
  }
  return opened ?? isPhone
}
