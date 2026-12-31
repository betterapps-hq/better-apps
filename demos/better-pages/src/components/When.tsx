import { useNow } from "../lib/useNow"

interface WhenProps {
  at: Date | string
  /** Puts it in words, given the time now. */
  say(at: Date, now: Date): string
}

/** When something happened, kept up to date. */
export function When({ at, say }: WhenProps) {
  const now = useNow()
  const date = new Date(at)
  return (
    <time dateTime={date.toISOString()} title={now ? date.toLocaleString("en-US") : undefined}>
      {/* A minute's clock can be behind what was written since. */}
      {now && say(date, new Date(Math.max(now, date.getTime())))}
    </time>
  )
}
