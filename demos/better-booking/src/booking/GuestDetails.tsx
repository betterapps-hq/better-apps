import { useDraftAttachments } from "@better-apps/attachments/react"
import { schedulingSubjectTypes } from "@better-apps/scheduling/client"
import { Button, Card, CardContent, CardFooter } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { getRouteApi } from "@tanstack/react-router"
import { useState } from "react"
import type { AttachmentTypes } from "../appTypes"
import { AddFileButton } from "../files/AddFileButton"
import { UploadCard } from "../files/UploadCard"
import { checkEmail, checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { formatLongDate, formatTime } from "../lib/dates"
import { describeHosts } from "../lib/hosts"
import { useAction } from "../lib/useAction"
import { count } from "../lib/words"
import { roomAt } from "../locations/roomNames"
import { startGuestSession } from "../session/guestSession"
import type { BookableEventType } from "../site/site.functions"
import { SiteTitle } from "../site/SiteTitle"
import { useSitePlaces } from "../site/useSitePlaces"
import { OtherWeeks } from "../times/OtherWeeks"
import { takenDates } from "../times/takenDates"
import type { Times } from "../times/useTimes"
import { alerts } from "../ui"

interface GuestDetailsProps {
  eventType: BookableEventType
  times: Times
  startTime: string
  /** How many weeks in a row. */
  occurrences: number
}

const route = getRouteApi("/book/$org/$slug")

/** Who a time is for, the last step of booking it. */
export function GuestDetails({ eventType, times, startTime, occurrences }: GuestDetailsProps) {
  const { title, hosts, availabilityMethod, requiresConfirmation, metadata } = eventType
  const { timeZone, book, writeError } = times
  const { org } = route.useParams()
  const { via } = route.useSearch()
  const navigate = route.useNavigate()
  const session = useAction()
  const files = useDraftAttachments<AttachmentTypes>(schedulingSubjectTypes.booking)
  const [fileError, setFileError] = useState<Error | null>(null)
  // On a weekly booking, the weeks that someone else has.
  const taken = occurrences > 1 ? takenDates(writeError) : []
  const left = occurrences - taken.length

  const form = useAppForm({
    defaultValues: { name: "", email: "" },
    onSubmitMeta: { skipTaken: false },
    onSubmit: async ({ value, meta: { skipTaken } }) => {
      if (files.busy) {
        setFileError(new Error("Wait for your files to finish uploading."))
        return
      }
      setFileError(null)
      // The session is what makes it theirs in this browser. On any other, the link in their email opens it.
      if (!(await session.run(startGuestSession))) {
        return
      }
      const booked = await book({
        ...value,
        startTime,
        timeZone,
        recurrenceCount: occurrences > 1 ? occurrences : undefined,
        skipTaken,
        additionalFields: { via }
      })
      if (!booked) {
        return
      }
      const { id } = booked.booking
      const hasFiles = await files.attachTo(id).then(
        () => true,
        () => false
      )
      await navigate({ to: "/book/$org/bookings/$id", params: { org, id }, search: { isNew: true } })
      if (!hasFiles) {
        alerts.error({ id: "files", title: "Your files weren’t added to the booking. Add them again on this page." })
      }
    }
  })

  async function addFiles(added: File[]) {
    setFileError(null)
    if (await session.run(startGuestSession)) {
      await files.add(added)
    }
  }

  const room = useSitePlaces().roomOf(eventType)
  const when = `${formatLongDate(startTime, timeZone)} at ${formatTime(startTime, timeZone)}`
  return (
    <div className="guest-details">
      <SiteTitle
        title={title}
        about={`${when}${occurrences > 1 ? ` and the same time each week, ${occurrences} times` : ""}, with ${describeHosts(hosts, availabilityMethod)}.${room ? ` In ${roomAt(room)}.` : ""}`}
      />
      <form.AppForm>
        <form.Form>
          <Card>
            <CardContent className="stack gap-6">
              <InputField
                form={form}
                name="name"
                label="Name"
                autoComplete="name"
                required
                validators={{ onSubmit: checkGiven("Enter your name.") }}
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- The step before is gone, and focus with it.
                autoFocus
                maxLength={100}
              />
              <InputField
                form={form}
                name="email"
                label="Email"
                type="email"
                autoComplete="email"
                hint={
                  requiresConfirmation
                    ? "We’ll email you when it’s confirmed."
                    : "We’ll email you the details, with a link to change them."
                }
                required
                maxLength={200}
                validators={{ onSubmit: checkGiven("Enter your email.", checkEmail) }}
              />
              {metadata.canAddFiles && (
                <section className="stack gap-3" aria-label="Files">
                  <div className="row">
                    <div className="grow">
                      <h2>Files</h2>
                      <p className="muted">Optional. Something to work on, or a question.</p>
                    </div>
                    <AddFileButton
                      subjectType={schedulingSubjectTypes.booking}
                      label="Add file"
                      onAdd={(added) => void addFiles(added)}
                    />
                  </div>
                  {files.uploads.length > 0 && (
                    <ul className="file-list">
                      {files.uploads.map((upload) => (
                        <li key={upload.id}>
                          <UploadCard upload={upload} onRemove={() => files.remove(upload.id)} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
              {taken.length > 0 && left > 0 ? (
                <OtherWeeks
                  taken={taken}
                  left={left}
                  timeZone={timeZone}
                  onBook={() => void form.handleSubmit({ skipTaken: true })}
                />
              ) : (
                <form.Refusal error={fileError ?? session.writeError ?? writeError} />
              )}
            </CardContent>
            <CardFooter className="card-buttons">
              <Button
                variant="outline"
                onClick={() => void navigate({ search: (previous) => ({ ...previous, details: undefined }) })}
              >
                Back
              </Button>
              <form.Submit busy="Booking">
                {requiresConfirmation ? "Ask for" : "Book"} {occurrences > 1 ? count(occurrences, "date") : "this time"}
              </form.Submit>
            </CardFooter>
          </Card>
        </form.Form>
      </form.AppForm>
    </div>
  )
}
