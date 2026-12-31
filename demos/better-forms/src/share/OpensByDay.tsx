import { DayBars } from "../components/DayBars"
import type { FormLink } from "./useFormLinks"
import { useOpensByDay } from "./useOpensByDay"

/** How often a short link was opened on each of the last days. */
export function OpensByDay({ link }: { link: FormLink }) {
  const days = useOpensByDay(link)
  return days && <DayBars days={days} one="open" labelEvery={days.length} />
}
