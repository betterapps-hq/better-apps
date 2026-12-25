import { Button, Card, CardAction, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { formatRange, formatTimes, joinNames } from "../lib/dates"
import type { HoursChange } from "../scheduling/types"
import { AddChangeDialog } from "./AddChangeDialog"

interface HoursChangesProps {
  changes: readonly HoursChange[]
  today: string
  onChange: (changes: HoursChange[]) => void
  isDisabled: boolean
}

/** Such as "Off, half-term" or "9:00 AM to 12:30 PM only". */
function describe({ hours, note }: HoursChange): string {
  const what = hours.length ? `${joinNames(hours.map(([from, to]) => formatTimes(from, to)))} only` : "Off"
  return note ? `${what}, ${note}` : what
}

/** Dates that differ from someone's usual week: time off, and days with other hours. */
export function HoursChanges({ changes, today, onChange, isDisabled }: HoursChangesProps) {
  const [isAdding, setAdding] = useState(false)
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
        {changes.length ? (
          <ul className="lined">
            {changes.map((change) => {
              const dates = formatRange(change.from, change.to)
              return (
                <li key={`${change.from} ${change.to}`} className="hours-change">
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
          today={today}
          onClose={() => setAdding(false)}
          onAdd={(added) => {
            // The same dates again replace what was there.
            const others = changes.filter(({ from, to }) => from !== added.from || to !== added.to)
            onChange([...others, added].toSorted((one, other) => one.from.localeCompare(other.from)))
            setAdding(false)
          }}
        />
      )}
    </Card>
  )
}
