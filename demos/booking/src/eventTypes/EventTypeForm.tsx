import { Button, Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { CopyIcon } from "lucide-react"
import { PageHeader } from "../components/PageHeader"
import { useAppForm } from "../forms/useAppForm"
import { copyText } from "../lib/copyText"
import type { EventType } from "../lib/scheduling"
import { shownAddress } from "../lib/words"
import { useViewer } from "../session/useViewer"
import { hostingOf, hostingSettings, type Hosting } from "./hosting"
import { HostsCard } from "./HostsCard"
import {
  breakChoices,
  daysAheadChoices,
  lengthChoices,
  noticeChoices,
  perDayChoices,
  weeksChoices
} from "./limitChoices"

/** What the form holds. A list to pick from has text, so numbers are text here too. */
function valuesOf(eventType: EventType | null, ownId: string) {
  return {
    title: eventType?.title ?? "",
    description: eventType?.description ?? "",
    durationMinutes: String(eventType?.durationMinutes ?? 30),
    location: eventType?.location ?? "",
    isLocationPublic: eventType?.isLocationPublic ?? false,
    minimumBookingNotice: String(eventType?.minimumBookingNotice ?? 240),
    availableDaysInFuture: String(eventType?.availableDaysInFuture ?? 60),
    bufferAfter: String(eventType?.bufferAfter ?? 0),
    maxPerDay: String(eventType?.maxPerDay ?? 0),
    hosting: (eventType ? hostingOf(eventType) : { way: "one", userIds: [ownId] }) as Hosting,
    requiresConfirmation: eventType?.requiresConfirmation ?? false,
    canRepeat: Boolean(eventType?.recurrence),
    maxOccurrences: String(eventType?.recurrence ? eventType.maxOccurrences : 12),
    canAddFiles: eventType?.metadata.canAddFiles ?? false
  }
}

function settingsOf(values: ReturnType<typeof valuesOf>) {
  const { title, description, location, isLocationPublic, hosting, requiresConfirmation, canRepeat, canAddFiles } =
    values
  return {
    title,
    description: description || null,
    durationMinutes: Number(values.durationMinutes),
    location: location || null,
    isLocationPublic,
    ...hostingSettings(hosting),
    minimumBookingNotice: Number(values.minimumBookingNotice),
    availableDaysInFuture: Number(values.availableDaysInFuture),
    bufferAfter: Number(values.bufferAfter),
    maxPerDay: Number(values.maxPerDay) || null,
    requiresConfirmation,
    recurrence: canRepeat ? "FREQ=WEEKLY" : null,
    maxOccurrences: canRepeat ? Number(values.maxOccurrences) : 1,
    metadata: { canAddFiles }
  }
}

export type EventTypeSettings = ReturnType<typeof settingsOf>

interface EventTypeFormProps {
  /** The one to change, or `null` to make one. */
  eventType: EventType | null
  canManage: boolean
  onSave: (settings: EventTypeSettings) => Promise<void>
  writeError: Error | null
}

/** Everything about an event type, to change it or to make one. */
export function EventTypeForm({ eventType, canManage, onSave, writeError }: EventTypeFormProps) {
  const viewer = useViewer()
  const form = useAppForm({
    defaultValues: valuesOf(eventType, viewer.id),
    onSubmit: ({ value }) => onSave(settingsOf(value))
  })
  const address = eventType && `${viewer.organization.site}/${eventType.metadata.slug}`
  const isDisabled = !canManage
  // Scheduling keeps where it is from colleagues who only look, unless everyone gets to see it.
  const hasLocation = canManage || Boolean(eventType?.isLocationPublic)

  return (
    <form.AppForm>
      <form.Form className="stack gap-6">
        <PageHeader
          title={eventType?.title ?? "New event type"}
          about={address ? shownAddress(address) : "Something people book one-on-one"}
        >
          {address && (
            <Button variant="outline" onClick={() => void copyText(address, "Link")}>
              <CopyIcon />
              Copy link
            </Button>
          )}
          {canManage && <form.Submit>{eventType ? "Save changes" : "Create event type"}</form.Submit>}
        </PageHeader>
        <form.Refusal error={writeError} />
        <div className="columns event-type-columns">
          <div className="stack gap-6">
            <Card>
              <CardHeader>
                <h2>Details</h2>
              </CardHeader>
              <CardContent className="stack gap-6">
                <form.AppField name="title">
                  {({ Text }) => (
                    <Text label="Name" placeholder="Trial lesson" required maxLength={80} disabled={isDisabled} />
                  )}
                </form.AppField>
                <form.AppField name="description">
                  {({ Text }) => (
                    <Text
                      label="Description"
                      placeholder="What people get from it, in a line."
                      maxLength={300}
                      disabled={isDisabled}
                    />
                  )}
                </form.AppField>
                <div className="field-pair">
                  <form.AppField name="durationMinutes">
                    {({ Choice, state }) => (
                      <Choice label="Length" items={lengthChoices(Number(state.value))} isDisabled={isDisabled} />
                    )}
                  </form.AppField>
                  {hasLocation && (
                    <form.AppField name="location">
                      {({ Text }) => (
                        <Text label="Where" placeholder="Video call" maxLength={200} disabled={isDisabled} />
                      )}
                    </form.AppField>
                  )}
                </div>
                {hasLocation && (
                  <form.AppField name="isLocationPublic">
                    {({ OnOff }) => (
                      <OnOff
                        title="Show where on the booking page"
                        about="When it’s off, people see it once they’ve booked."
                        isDisabled={isDisabled}
                      />
                    )}
                  </form.AppField>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <h2>Limits</h2>
              </CardHeader>
              <CardContent className="stack gap-3">
                <form.AppField name="minimumBookingNotice">
                  {({ Setting, state }) => (
                    <Setting title="Notice" items={noticeChoices(Number(state.value))} isDisabled={isDisabled} />
                  )}
                </form.AppField>
                <form.AppField name="availableDaysInFuture">
                  {({ Setting, state }) => (
                    <Setting
                      title="How far ahead"
                      items={daysAheadChoices(Number(state.value))}
                      isDisabled={isDisabled}
                    />
                  )}
                </form.AppField>
                <form.AppField name="bufferAfter">
                  {({ Setting, state }) => (
                    <Setting title="Break after" items={breakChoices(Number(state.value))} isDisabled={isDisabled} />
                  )}
                </form.AppField>
                <form.AppField name="maxPerDay">
                  {({ Setting, state }) => (
                    <Setting title="Most in a day" items={perDayChoices(Number(state.value))} isDisabled={isDisabled} />
                  )}
                </form.AppField>
              </CardContent>
            </Card>
          </div>
          <div className="stack gap-6">
            <form.AppField name="hosting">
              {({ state, handleChange }) => (
                <HostsCard value={state.value} onChange={handleChange} isDisabled={isDisabled} />
              )}
            </form.AppField>
            <Card>
              <CardHeader>
                <h2>Booking</h2>
              </CardHeader>
              <CardContent className="stack booking-settings">
                <form.AppField name="requiresConfirmation">
                  {({ OnOff }) => <OnOff title="Host confirms each one" isDisabled={isDisabled} />}
                </form.AppField>
                <form.AppField name="canRepeat">
                  {({ OnOff }) => <OnOff title="Can repeat weekly" isDisabled={isDisabled} />}
                </form.AppField>
                <form.Subscribe selector={({ values }) => values.canRepeat}>
                  {(canRepeat) =>
                    canRepeat && (
                      <form.AppField name="maxOccurrences">
                        {({ Setting, state }) => (
                          <Setting title="Up to" items={weeksChoices(Number(state.value))} isDisabled={isDisabled} />
                        )}
                      </form.AppField>
                    )
                  }
                </form.Subscribe>
                <form.AppField name="canAddFiles">
                  {({ OnOff }) => <OnOff title="Guests can add files" isDisabled={isDisabled} />}
                </form.AppField>
              </CardContent>
            </Card>
          </div>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
