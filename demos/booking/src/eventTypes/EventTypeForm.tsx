import { Button, Card, CardContent, CardHeader } from "@buildkitgg/shadcn"
import { useNavigate } from "@tanstack/react-router"
import { CopyIcon } from "lucide-react"
import { useState } from "react"
import { ChoiceField } from "../components/ChoiceField"
import { ChoiceSetting } from "../components/ChoiceSetting"
import { PageHeader } from "../components/PageHeader"
import { PlaceField } from "../components/PlaceField"
import { SwitchSetting } from "../components/SwitchSetting"
import { TextField } from "../components/TextField"
import { copyText } from "../lib/copyText"
import { useAction } from "../lib/useAction"
import { shownAddress } from "../lib/words"
import { saveEventType, type EventTypeInput, type getEventType } from "../scheduling/host.functions"
import { useViewer } from "../session/useViewer"
import { HostsCard } from "./HostsCard"
import {
  breakChoices,
  daysAheadChoices,
  lengthChoices,
  noticeChoices,
  perDayChoices,
  weeksChoices
} from "./limitChoices"

interface EventTypeFormProps {
  loaded: Awaited<ReturnType<typeof getEventType>>
}

/** Everything about an event type, to change it or to make one. */
export function EventTypeForm({ loaded }: EventTypeFormProps) {
  const { eventType, canEdit, places, address, hosted, nextHostId } = loaded
  const viewer = useViewer()
  const navigate = useNavigate()
  const { isBusy, run } = useAction()
  const [draft, setDraft] = useState<EventTypeInput>(
    eventType ?? {
      title: "",
      description: "",
      durationMinutes: 30,
      location: "Video call",
      hosting: "one",
      hostIds: [viewer.id],
      minimumNotice: 240,
      daysAhead: 60,
      breakAfter: 0,
      maxPerDay: null,
      requiresConfirmation: false,
      maxOccurrences: 1,
      canAddFiles: false
    }
  )
  const change = (part: Partial<EventTypeInput>) => setDraft((current) => ({ ...current, ...part }))

  async function save() {
    const { title, description, durationMinutes, location, hosting, hostIds, minimumNotice, daysAhead } = draft
    const { breakAfter, maxPerDay, requiresConfirmation, maxOccurrences, canAddFiles } = draft
    const saved = await run(
      () =>
        saveEventType({
          data: {
            id: eventType?.id,
            title,
            description,
            durationMinutes,
            location,
            hosting,
            hostIds,
            minimumNotice,
            daysAhead,
            breakAfter,
            maxPerDay,
            requiresConfirmation,
            maxOccurrences,
            canAddFiles
          }
        }),
      { done: eventType ? "Changes saved" : `${title} is on your booking page` }
    )
    if (saved && !eventType) {
      await navigate({ to: "/event-types/$id", params: { id: saved.value.id } })
    }
  }

  return (
    <form
      className="stack gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <PageHeader
        title={eventType?.title ?? "New event type"}
        about={eventType ? shownAddress(address) : "Something people book one-on-one"}
      >
        {eventType && (
          <Button variant="outline" onClick={() => void copyText(address, "Link")}>
            <CopyIcon />
            Copy link
          </Button>
        )}
        {canEdit && (
          <Button type="submit" aria-disabled={isBusy}>
            {eventType ? "Save changes" : "Create event type"}
          </Button>
        )}
      </PageHeader>
      <div className="columns event-type-columns">
        <div className="stack gap-6">
          <Card>
            <CardHeader>
              <h2>Details</h2>
            </CardHeader>
            <CardContent className="stack gap-6">
              <TextField
                label="Name"
                placeholder="Trial lesson"
                required
                maxLength={80}
                value={draft.title}
                onChange={(title) => change({ title })}
                disabled={!canEdit}
              />
              <TextField
                label="Description"
                placeholder="What people get from it, in a line."
                maxLength={300}
                value={draft.description}
                onChange={(description) => change({ description })}
                disabled={!canEdit}
              />
              <div className="field-pair">
                <ChoiceField
                  label="Length"
                  items={lengthChoices(draft.durationMinutes)}
                  value={String(draft.durationMinutes)}
                  onChange={(next) => change({ durationMinutes: Number(next) })}
                  isDisabled={!canEdit}
                />
                <PlaceField
                  places={places}
                  value={draft.location}
                  onChange={(location) => change({ location })}
                  isDisabled={!canEdit}
                />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <h2>Limits</h2>
            </CardHeader>
            <CardContent className="stack gap-3">
              <ChoiceSetting
                title="Notice"
                items={noticeChoices(draft.minimumNotice)}
                value={String(draft.minimumNotice)}
                onChange={(next) => change({ minimumNotice: Number(next) })}
                isDisabled={!canEdit}
              />
              <ChoiceSetting
                title="How far ahead"
                items={daysAheadChoices(draft.daysAhead)}
                value={String(draft.daysAhead)}
                onChange={(next) => change({ daysAhead: Number(next) })}
                isDisabled={!canEdit}
              />
              <ChoiceSetting
                title="Break after"
                items={breakChoices(draft.breakAfter)}
                value={String(draft.breakAfter)}
                onChange={(next) => change({ breakAfter: Number(next) })}
                isDisabled={!canEdit}
              />
              <ChoiceSetting
                title="Most in a day"
                items={perDayChoices(draft.maxPerDay ?? 0)}
                value={String(draft.maxPerDay ?? 0)}
                onChange={(next) => change({ maxPerDay: Number(next) || null })}
                isDisabled={!canEdit}
              />
            </CardContent>
          </Card>
        </div>
        <div className="stack gap-6">
          <HostsCard
            hosting={draft.hosting}
            hostIds={draft.hostIds}
            hosted={eventType && hosted}
            nextHostId={nextHostId}
            onChange={change}
            isDisabled={!canEdit}
          />
          <Card>
            <CardHeader>
              <h2>Booking</h2>
            </CardHeader>
            <CardContent className="stack booking-settings">
              <SwitchSetting
                title="Host confirms each one"
                isOn={draft.requiresConfirmation}
                onChange={(requiresConfirmation) => change({ requiresConfirmation })}
                isDisabled={!canEdit}
              />
              <SwitchSetting
                title="Can repeat weekly"
                isOn={draft.maxOccurrences > 1}
                onChange={(isOn) => change({ maxOccurrences: isOn ? 12 : 1 })}
                isDisabled={!canEdit}
              />
              {draft.maxOccurrences > 1 && (
                <ChoiceSetting
                  title="Up to"
                  items={weeksChoices(draft.maxOccurrences)}
                  value={String(draft.maxOccurrences)}
                  onChange={(next) => change({ maxOccurrences: Number(next) })}
                  isDisabled={!canEdit}
                />
              )}
              <SwitchSetting
                title="Guests can add files"
                isOn={draft.canAddFiles}
                onChange={(canAddFiles) => change({ canAddFiles })}
                isDisabled={!canEdit}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </form>
  )
}
