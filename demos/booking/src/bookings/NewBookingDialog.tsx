import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel
} from "@buildkitgg/shadcn"
import { useId, useState } from "react"
import { Choice } from "../components/Choice"
import { TextField } from "../components/TextField"
import { formatShortDate, formatTime } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { useLoaded } from "../lib/useLoaded"
import { createBooking, getOpenTimes, getPlaces, listEventTypes } from "../scheduling/host.functions"
import { repeatChoices } from "../times/repeatChoices"
import { TimePicker } from "../times/TimePicker"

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
  const ids = useId()
  const { value } = useLoaded("event types", async () => {
    const [{ eventTypes }, { now }] = await Promise.all([listEventTypes(), getPlaces()])
    return { eventTypes, now }
  })
  const [eventTypeId, setEventTypeId] = useState("")
  const [weeks, setWeeks] = useState("1")
  const [start, setStart] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useAction()
  const eventType = value?.eventTypes.find(({ id }) => id === eventTypeId) ?? value?.eventTypes[0]
  if (!value) {
    return <p className="muted">Loading</p>
  }
  if (!eventType) {
    return <p className="muted">Make an event type first, so there’s something to book.</p>
  }
  const occurrences = Math.min(Number(weeks), eventType.maxOccurrences)

  async function book() {
    if (!eventType || !start) {
      setError("Pick a time first.")
      return
    }
    setError(null)
    const booked = await run(
      () => createBooking({ data: { eventTypeId: eventType.id, start, occurrences, guest: { name, email } } }),
      { done: `Booked for ${name}`, onRefused: setError }
    )
    if (booked) {
      onClose()
    }
  }

  return (
    <form
      className="stack gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void book()
      }}
    >
      <div className="field-pair">
        <Field>
          <FieldLabel htmlFor={`${ids}-type`}>Event type</FieldLabel>
          <Choice
            id={`${ids}-type`}
            items={value.eventTypes.map(({ id, title }) => ({ value: id, label: title }))}
            value={eventType.id}
            onChange={(next) => {
              setEventTypeId(next)
              setWeeks("1")
              setStart(null)
            }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${ids}-weeks`}>How often</FieldLabel>
          <Choice
            id={`${ids}-weeks`}
            items={repeatChoices(eventType.maxOccurrences)}
            value={String(occurrences)}
            onChange={(next) => {
              setWeeks(next)
              setStart(null)
            }}
            isDisabled={eventType.maxOccurrences === 1}
          />
        </Field>
      </div>
      <TimePicker
        now={value.now}
        loadKey={`${eventType.id} ${occurrences}`}
        load={async (from, to) => {
          const days = await getOpenTimes({ data: { eventTypeId: eventType.id, from, to, occurrences } })
          return days.map((day) => ({ date: day.date, times: day.times.map((time) => time.start) }))
        }}
        occurrences={occurrences}
        selected={start}
        onSelect={setStart}
      />
      <div className="field-pair">
        <TextField label="Name" required maxLength={100} value={name} onChange={setName} />
        <TextField label="Email" type="email" required maxLength={200} value={email} onChange={setEmail} />
      </div>
      {error && <FieldError role="alert">{error}</FieldError>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button type="submit" aria-disabled={isBusy}>
          {start ? `Book ${formatShortDate(start)}, ${formatTime(start)}` : "Book"}
        </Button>
      </DialogFooter>
    </form>
  )
}
