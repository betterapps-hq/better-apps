import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useState } from "react"
import { ChoiceField } from "../components/ChoiceField"
import { LoadError } from "../components/LoadError"
import { checkEmail, checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { announce } from "../lib/announce"
import { formatShortDate, formatTime } from "../lib/dates"
import { useEventType, useEventTypes } from "../lib/scheduling"
import { useEveryPage } from "../lib/useEveryPage"
import { useViewer } from "../session/useViewer"
import { OtherWeeks } from "../times/OtherWeeks"
import { repeatChoices } from "../times/repeatChoices"
import { takenDates } from "../times/takenDates"
import { TimePicker } from "../times/TimePicker"
import { useTimes } from "../times/useTimes"
import { useHostTimeZone } from "../timeZones/useHostTimeZone"

interface NewBookingDialogProps {
  isOpen: boolean
  onClose: () => void
}

/** Books a time for someone, such as when they call. */
export function NewBookingDialog({ isOpen, onClose }: NewBookingDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="time-dialog">
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>Book a time for someone. We’ll email them the details.</DialogDescription>
        </DialogHeader>
        {isOpen && <NewBookingForm onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function NewBookingForm({ onClose }: { onClose: () => void }) {
  const viewer = useViewer()
  const timeZone = useHostTimeZone()
  const list = useEveryPage(useEventTypes({ orgId: viewer.organization.id, limit: 100 }))
  const { eventTypes, state } = list
  const [eventTypeId, setEventTypeId] = useState<string | null>(null)
  const [weeks, setWeeks] = useState("1")
  const eventType = eventTypes.find(({ id }) => id === eventTypeId) ?? eventTypes[0] ?? null
  const picked = useEventType(eventType?.id ?? null)
  // Booking for someone else is for an event type's hosts, and whoever runs the organization.
  const canBookFor = picked.viewer.isHost || picked.viewer.canManage
  const times = useTimes({ eventType, timeZone })
  const { startTime, writeError } = times
  const occurrences = Number(weeks)
  const taken = occurrences > 1 ? takenDates(writeError) : []
  const left = occurrences - taken.length
  const form = useAppForm({
    defaultValues: { name: "", email: "" },
    onSubmitMeta: { skipTaken: false },
    onSubmit: async ({ value, meta: { skipTaken } }) => {
      if (
        startTime &&
        (await times.book({
          startTime,
          person: value,
          recurrenceCount: occurrences > 1 ? occurrences : undefined,
          skipTaken,
          additionalFields: {}
        }))
      ) {
        announce(`Booked for ${value.name}`)
        onClose()
      }
    }
  })
  if (state === "error") {
    return <LoadError of={list} />
  }
  if (!eventType) {
    return (
      <p className="muted">
        {state === "ready" ? "Make an event type first, so there’s something to book." : "Loading event types"}
      </p>
    )
  }

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <div className="field-pair">
          <ChoiceField
            label="Event type"
            items={eventTypes.map(({ id, title }) => ({ value: id, label: title }))}
            value={eventType.id}
            onChange={(next) => {
              setEventTypeId(next)
              setWeeks("1")
              times.pickTime(null)
            }}
          />
          <ChoiceField
            label="How often"
            items={repeatChoices(eventType.recurrence ? eventType.maxOccurrences : 1)}
            value={weeks}
            onChange={setWeeks}
            isDisabled={!eventType.recurrence}
          />
        </div>
        <TimePicker times={times} />
        <div className="field-pair">
          <InputField
            form={form}
            name="name"
            label="Name"
            required
            validators={{ onSubmit: checkGiven("Enter their name.") }}
            maxLength={100}
          />
          <InputField
            form={form}
            name="email"
            label="Email"
            type="email"
            required
            maxLength={200}
            validators={{ onSubmit: checkGiven("Enter their email.", checkEmail) }}
          />
        </div>
        {taken.length > 0 && left > 0 ? (
          <OtherWeeks
            taken={taken}
            left={left}
            timeZone={timeZone}
            onBook={() => void form.handleSubmit({ skipTaken: true })}
          />
        ) : (
          <form.Refusal error={writeError} />
        )}
        {picked.eventType && !canBookFor && (
          <output className="muted">
            Only its hosts, or someone who runs the organization, can book this for someone else.
          </output>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <form.Submit isDisabled={!startTime || !canBookFor}>
            {startTime
              ? `Book ${formatShortDate(startTime, timeZone)}, ${formatTime(startTime, timeZone)}`
              : "Pick a time first"}
          </form.Submit>
        </DialogFooter>
      </form.Form>
    </form.AppForm>
  )
}
