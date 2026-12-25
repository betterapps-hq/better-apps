import { TimeZoneField } from "./TimeZoneField"
import { useGuestTimeZone } from "./useGuestTimeZone"

/** The time zone a booking page shows its times in, to change it. */
export function GuestTimeZone() {
  const { timeZone, setTimeZone } = useGuestTimeZone()
  return <TimeZoneField value={timeZone} onChange={setTimeZone} />
}
