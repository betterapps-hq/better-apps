import { hoursOn } from "@better-apps/scheduling/client"
import { Button, Card, CardAction, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { CalendarOffIcon, Clock3Icon, Trash2Icon } from "lucide-react"
import type { ReactNode } from "react"
import { formatRange, inZone, isoDate } from "../lib/dates"
import { weekdayName, weekdayOf, weekdays } from "../lib/weekdays"
import { formatDayHours, minutesOf } from "../times/clock"
import { timeZoneCity } from "../timeZones/TimeZoneField"
import { changesAhead, type ComingChange, type OpeningHours } from "./openingHours"

interface HoursCardProps {
  hours: OpeningHours
  now: Date
  /** What changes its week, for people who can. */
  change?: ReactNode
  /** What adds a closed day. */
  add?: ReactNode
  /** Takes one of the days that differ off again. */
  onRemove?: (change: ComingChange) => void
}

/** Every day's bar shows the same part of a day, longer where a building opens earlier or closes later. */
const shownMinutes = { from: 8 * 60, to: 22 * 60 }

/** When a building is open: its usual week with today's hours in it, and the days that differ. */
export function HoursCard({ hours: place, now, change, add, onRemove }: HoursCardProps) {
  const { hours, timeZone } = place
  const local = inZone(now, timeZone)
  const today = weekdayOf(local)
  const week = weekdays.map((day) => ({
    day,
    ranges: day === today ? hoursOn(place, isoDate(local)).hours : (hours[day] ?? [])
  }))
  const all = week.flatMap(({ ranges }) => ranges)
  const from = Math.min(shownMinutes.from, ...all.map(([opens]) => minutesOf(opens)))
  const to = Math.max(shownMinutes.to, ...all.map(([, closes]) => minutesOf(closes)))
  const share = (minutes: number) => `${(100 * minutes) / (to - from)}%`
  const changes = changesAhead(place, now)
  return (
    <Card className="hours-card">
      <CardHeader>
        <h2 className="section-heading">Opening hours</h2>
        <CardDescription>{timeZoneCity(timeZone)} time</CardDescription>
        {change && <CardAction>{change}</CardAction>}
      </CardHeader>
      <CardContent className="stack gap-6">
        <ul className="hours-week">
          {week.map(({ day, ranges }) => (
            <li key={day} aria-current={day === today ? "date" : undefined}>
              <span>{weekdayName(day)}</span>
              <span className="hours-bar" aria-hidden="true">
                {ranges.map(([opens, closes]) => (
                  <span
                    key={opens}
                    style={{
                      insetInlineStart: share(minutesOf(opens) - from),
                      width: share(minutesOf(closes) - minutesOf(opens))
                    }}
                  />
                ))}
              </span>
              <span className={ranges.length ? undefined : "muted"}>{formatDayHours(ranges) || "Closed"}</span>
            </li>
          ))}
        </ul>
        <section className="stack gap-3 hours-changes">
          <div className="row">
            <h3 className="grow">Closed days and other hours</h3>
            {add}
          </div>
          {changes.length ? (
            <ul className="stack gap-4">
              {changes.map((each) => {
                const { hours: open, note } = each.change
                const what = open.length ? formatDayHours(open) : "Closed"
                const dates = formatRange(each.from, each.to)
                const Icon = open.length ? Clock3Icon : CalendarOffIcon
                return (
                  <li key={`${each.from} ${each.to}`} className="row">
                    <span className="hours-change-mark">
                      <Icon aria-hidden="true" />
                    </span>
                    <div className="grow">
                      <strong>{dates}</strong>
                      <p className="muted">{note ? `${what}, ${note}` : what}</p>
                    </div>
                    {onRemove && (
                      <Button
                        className="remove-hours"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${dates}`}
                        onClick={() => onRemove(each)}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="muted">Nothing coming up.</p>
          )}
        </section>
      </CardContent>
    </Card>
  )
}
