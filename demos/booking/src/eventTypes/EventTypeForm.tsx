import { Button, Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { InputField, SwitchField } from "@buildkitgg/shadcn-tanstack-form"
import { CopyIcon } from "lucide-react"
import { PageHeader } from "../components/PageHeader"
import { checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { copyText } from "../lib/copyText"
import type { EventType } from "../lib/scheduling"
import { shownAddress } from "../lib/words"
import { useViewer } from "../session/useViewer"
import { settingsOf, valuesOf, type EventTypeSettings } from "./eventTypeValues"
import { HostsCard } from "./HostsCard"
import { LessonRoomCard } from "./LessonRoomCard"
import {
  breakChoices,
  daysAheadChoices,
  lengthChoices,
  noticeChoices,
  perDayChoices,
  weeksChoices
} from "./limitChoices"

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
                <InputField
                  form={form}
                  name="title"
                  label="Name"
                  placeholder="Trial lesson"
                  required
                  validators={{ onSubmit: checkGiven("Enter a name.") }}
                  maxLength={80}
                  disabled={isDisabled}
                />
                <InputField
                  form={form}
                  name="description"
                  label="Description"
                  placeholder="What people get from it, in a line."
                  maxLength={300}
                  disabled={isDisabled}
                />
                <form.AppField name="durationMinutes">
                  {({ Choice, state }) => (
                    <Choice label="Length" items={lengthChoices(Number(state.value))} isDisabled={isDisabled} />
                  )}
                </form.AppField>
              </CardContent>
            </Card>
            {hasLocation && <LessonRoomCard form={form} isDisabled={isDisabled} />}
            <Card>
              <CardHeader>
                <h2>Limits</h2>
              </CardHeader>
              <CardContent className="stack gap-3">
                <form.AppField name="minimumBookingNotice">
                  {({ Choice, state }) => (
                    <Choice
                      orientation="horizontal"
                      label="Notice"
                      items={noticeChoices(Number(state.value))}
                      isDisabled={isDisabled}
                    />
                  )}
                </form.AppField>
                <form.AppField name="availableDaysInFuture">
                  {({ Choice, state }) => (
                    <Choice
                      orientation="horizontal"
                      label="How far ahead"
                      items={daysAheadChoices(Number(state.value))}
                      isDisabled={isDisabled}
                    />
                  )}
                </form.AppField>
                <form.AppField name="bufferAfter">
                  {({ Choice, state }) => (
                    <Choice
                      orientation="horizontal"
                      label="Break after"
                      items={breakChoices(Number(state.value))}
                      isDisabled={isDisabled}
                    />
                  )}
                </form.AppField>
                <form.AppField name="maxPerDay">
                  {({ Choice, state }) => (
                    <Choice
                      orientation="horizontal"
                      label="Most in a day"
                      items={perDayChoices(Number(state.value))}
                      isDisabled={isDisabled}
                    />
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
                <SwitchField
                  form={form}
                  name="requiresConfirmation"
                  label="Host confirms each one"
                  disabled={isDisabled}
                />
                <SwitchField form={form} name="canRepeat" label="Can repeat weekly" disabled={isDisabled} />
                <form.Subscribe selector={({ values }) => values.canRepeat}>
                  {(canRepeat) =>
                    canRepeat && (
                      <form.AppField name="maxOccurrences">
                        {({ Choice, state }) => (
                          <Choice
                            orientation="horizontal"
                            label="Up to"
                            items={weeksChoices(Number(state.value))}
                            isDisabled={isDisabled}
                          />
                        )}
                      </form.AppField>
                    )
                  }
                </form.Subscribe>
                <SwitchField form={form} name="canAddFiles" label="Guests can add files" disabled={isDisabled} />
              </CardContent>
            </Card>
          </div>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
