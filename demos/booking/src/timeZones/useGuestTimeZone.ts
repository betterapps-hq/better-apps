import { useSessionStorage } from "@mantine/hooks"
import { useBrowserTimeZone } from "./useBrowserTimeZone"

/** The time zone a guest sees times in: their browser's, until they pick another for the visit. */
export function useGuestTimeZone() {
  const browser = useBrowserTimeZone()
  const [chosen, setTimeZone] = useSessionStorage<string | null>({ key: "time-zone", defaultValue: null })
  return { timeZone: chosen ?? browser, setTimeZone }
}
