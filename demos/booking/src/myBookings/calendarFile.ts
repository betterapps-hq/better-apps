interface CalendarDate {
  id: string
  title: string
  startTime: string
  endTime: string
  /** How often it changed, so a newer file changes what's in the calendar. */
  sequence: number
}

/** A moment the way calendar files write it, such as `20270118T170000Z`. */
const stamp = (moment: string | Date) => new Date(moment).toISOString().replaceAll(/[-:]|\.\d+/g, "")

const escaped = (text: string) => text.replaceAll(/[\\;,]/g, String.raw`\$&`).replaceAll("\n", String.raw`\n`)

/** The address of a file that puts a date in someone's own calendar. */
export function calendarFile({ id, title, startTime, endTime, sequence }: CalendarDate, where: string | null): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Better Booking//EN",
    "BEGIN:VEVENT",
    `UID:${id}`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(startTime)}`,
    `DTEND:${stamp(endTime)}`,
    `SUMMARY:${escaped(title)}`,
    ...(where ? [`LOCATION:${escaped(where)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR"
  ]
  // A long line goes on in the next one, after a space.
  const text = lines.map((line) => `${line.replaceAll(/.{60}(?=.)/gu, "$&\r\n ")}\r\n`).join("")
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(text)}`
}
