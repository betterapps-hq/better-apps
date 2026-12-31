import { useSyncExternalStore } from "react"

const never = () => () => undefined

/** The time zone of whoever is looking. The server can't know it, so a page starts in UTC and changes as it opens. */
export const useBrowserTimeZone = () =>
  useSyncExternalStore(
    never,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => "UTC"
  )
