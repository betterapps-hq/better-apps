import { useViewer } from "../session/useViewer"
import { useBrowserTimeZone } from "./useBrowserTimeZone"

/** The time zone a host's pages are in: the one of their hours, or the browser's before they have any. */
export function useHostTimeZone(): string {
  const browser = useBrowserTimeZone()
  return useViewer().timeZone ?? browser
}
