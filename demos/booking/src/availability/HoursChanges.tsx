import { Button, Card, CardAction, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { formatRange, inZone, isoDate } from "../lib/dates"
import { useNow } from "../lib/useNow"
import { joinNames } from "../lib/words"
import { formatClockRange } from "../times/clock"
import { AddChangeDialog } from "./AddChangeDialog"
import { datesOf, type HoursChange } from "./hoursForm"

interface HoursChangesProps {
  changes: readonly HoursChange[]
  onChange: (changes: HoursChange[]) => void
  /** Where these hours are. */
  timeZone: string
  isDisabled: boolean
}

/** Such as "Off, half-term" or "9:00 AM to 12:30 PM only". */
function describe({ hours, note }: HoursChange): string {
  const what = hours.length ? `${joinNames(hours.map(formatClockRange))} only` : "Off"
  return note ? `${what}, ${note}` : what
}

/** Dates that differ from someone's usual week: time off, and days with other hours. */
export function HoursChanges({ changes, onChange, timeZone, isDisabled }: HoursChangesProps) {
  const [isAdding, setAdding] = useState(false)
  const today = isoDate(inZone(useNow(), timeZone))
  const ahead = changes
    .map((change) => ({ change, ...datesOf(change) }))
    .filter(({ to }) => to >= today)
    .toSorted((one, other) => one.from.localeCompare(other.from))
  return (
    <Card>
      <CardHeader>
        <h2>Time off and changes</h2>
        {!isDisabled && (
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <PlusIcon />
              Add
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {ahead.length ? (
          <ul className="lined">
            {ahead.map(({ change, from, to }) => {
              const dates = formatRange(from, to)
              return (
                <li key={`${from} ${to}`} className="hours-change">
                  <div className="grow">
                    <strong>{dates}</strong>
                    <p className="muted">{describe(change)}</p>
                  </div>
                  {!isDisabled && (
                    <Button
                      className="remove-hours"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${dates}`}
                      onClick={() => onChange(changes.filter((other) => other !== change))}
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
      </CardContent>
      {isAdding && (
        <AddChangeDialog
          onClose={() => setAdding(false)}
          onAdd={(added) => {
            // The same dates again replace what was there.
            const others = changes.map(datesOf)
            const same = others.findIndex(({ from, to }) => from === added.from && to === added.to)
            onChange(same === -1 ? [...changes, added] : changes.with(same, added))
            setAdding(false)
          }}
        />
      )}
    </Card>
  )
}
