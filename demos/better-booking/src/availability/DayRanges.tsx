import { Button } from "@buildkitgg/shadcn"
import { Trash2Icon } from "lucide-react"
import { useRef } from "react"
import { formatClockRange } from "../times/clock"
import { HoursRange } from "./HoursRange"
import type { TimeRange } from "./moreHours"

interface DayRangesProps {
  /** Such as "Monday", where there's more than one day to tell apart. */
  day?: string
  ranges: readonly TimeRange[]
  onChange: (ranges: TimeRange[]) => void
  isDisabled?: boolean
  /** What it says without any hours. */
  off?: string
}

/** The parts of a day someone can be booked in. Any of them can be removed while there are others. */
export function DayRanges({ day, ranges, onChange, isDisabled, off = "Unavailable" }: DayRangesProps) {
  const list = useRef<HTMLDivElement>(null)
  const label = day ?? "Hours"
  return (
    <div ref={list} className="day-ranges">
      {ranges.map((range, index) => (
        // The hours have nothing but their place to tell them apart.
        <div key={index} className="row">
          <HoursRange
            label={ranges.length > 1 ? `${label}, part ${index + 1}` : label}
            hours={range}
            after={ranges[index - 1]?.[1]}
            before={ranges[index + 1]?.[0]}
            onChange={(changed) => onChange(ranges.map((other, place) => (place === index ? changed : other)))}
            isDisabled={isDisabled}
          />
          {ranges.length > 1 && !isDisabled && (
            <Button
              className="remove-hours"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${formatClockRange(range)}${day ? ` on ${day}` : ""}`}
              onClick={() => {
                // The first list of times stays, so the keyboard keeps its place.
                list.current?.querySelector("button")?.focus()
                onChange(ranges.filter((other) => other !== range))
              }}
            >
              <Trash2Icon />
            </Button>
          )}
        </div>
      ))}
      {!ranges.length && <span className="muted">{off}</span>}
    </div>
  )
}
