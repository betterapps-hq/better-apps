import { useSyncExternalStore } from "react"

const minute = 60_000

function subscribe(listener: () => void) {
  const timer = setInterval(listener, minute / 2)
  return () => clearInterval(timer)
}

const thisMinute = () => Math.floor(Date.now() / minute) * minute

/**
 * The time to the minute, or `null` on the server and until the page has started, because the server doesn't know the
 * viewer's time zone.
 */
export const useNow = (): number | null => useSyncExternalStore(subscribe, thisMinute, () => null)
