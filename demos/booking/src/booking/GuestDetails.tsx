import { useDraftAttachments } from "@better-apps/attachments/react"
import { Button, Card, CardContent, CardFooter, FieldError } from "@buildkitgg/shadcn"
import { getRouteApi } from "@tanstack/react-router"
import { useState, type FormEvent } from "react"
import type { AttachmentTypes } from "../appTypes"
import { TextField } from "../components/TextField"
import { AddFileButton } from "../files/AddFileButton"
import { UploadCard } from "../files/UploadCard"
import { dateOf, formatDates, formatLongDate, formatTime, weekdayName } from "../lib/dates"
import { useAction } from "../lib/useAction"
import { atPlace, count, nounOf } from "../lib/words"
import { subjectTypes } from "../scheduling/feature"
import { bookTime, type BookableEventType } from "../scheduling/guest.functions"
import { startGuestSession } from "../session/guestSession"
import { SiteTitle } from "../site/SiteTitle"
import { weeklyFrom } from "../times/calendarDates"
import { alerts } from "../ui"
import { describeHosts } from "./describeHosts"

interface GuestDetailsProps {
  item: BookableEventType
  time: string
  occurrences: number
}

const route = getRouteApi("/book/$org/$slug")

/** Who a time is for, the last step of booking it. */
export function GuestDetails({ item, time, occurrences }: GuestDetailsProps) {
  const { title, hosts, hosting, location, canAddFiles, requiresConfirmation } = item
  const { org, slug } = route.useParams()
  const { via } = route.useSearch()
  const navigate = route.useNavigate()
  const { isBusy, run } = useAction()
  const files = useDraftAttachments<AttachmentTypes>(subjectTypes.booking)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [error, setError] = useState<string | null>(null)
  const noun = nounOf(title)
  const dates = weeklyFrom(dateOf(time), occurrences)

  async function addFiles(added: File[]) {
    try {
      await startGuestSession()
      await files.add(added)
    } catch (caught) {
      console.error(caught)
      setError("The file wasn’t added. Try again.")
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (files.busy) {
      setError("Wait for your files to finish uploading.")
      return
    }
    setError(null)
    const booked = await run(
      async () => {
        await startGuestSession()
        const fileIds = files.uploads.flatMap(({ file }) => (file ? [file.id] : []))
        return bookTime({ data: { org, slug, start: time, occurrences, guest: { name, email }, fileIds, via } })
      },
      { onRefused: setError }
    )
    if (booked) {
      files.clear()
      await navigate({
        to: "/book/$org/bookings/$id",
        params: { org, id: booked.value.bookingId },
        search: { isNew: true }
      })
      if (booked.value.lostFiles) {
        alerts.error({ id: "files", title: "Your files weren’t added to the booking. Add them again on this page." })
      }
    }
  }

  const when =
    occurrences > 1
      ? `${weekdayName(time)}s at ${formatTime(time)}, ${formatDates(dates)}`
      : `${formatLongDate(time)} at ${formatTime(time)}`
  return (
    <div className="guest-details">
      <SiteTitle title={title} about={`${when}, with ${describeHosts(hosts, hosting)} ${atPlace(location)}`} />
      <form onSubmit={(event) => void handleSubmit(event)}>
        <Card>
          <CardContent className="stack gap-6">
            <TextField
              label="Name"
              name="name"
              autoComplete="name"
              required
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- The step before is gone, and focus with it.
              autoFocus
              maxLength={100}
              value={name}
              onChange={setName}
            />
            <TextField
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              hint={
                requiresConfirmation
                  ? "We’ll email you when it’s confirmed."
                  : "We’ll email you the details, with a link to change them."
              }
              required
              maxLength={200}
              value={email}
              onChange={setEmail}
            />
            {canAddFiles && (
              <section className="stack gap-3" aria-label="Files">
                <div className="row">
                  <div className="grow">
                    <h2>Files</h2>
                    <p className="muted">Optional. Something to work on, or a question.</p>
                  </div>
                  <AddFileButton label="Add file" onAdd={(added) => void addFiles(added)} />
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
            {error && <FieldError role="alert">{error}</FieldError>}
          </CardContent>
          <CardFooter className="card-buttons">
            <Button
              variant="outline"
              onClick={() => void navigate({ search: (previous) => ({ ...previous, details: undefined }) })}
            >
              Back
            </Button>
            <Button type="submit" aria-disabled={isBusy}>
              {requiresConfirmation ? "Ask for" : "Book"}{" "}
              {occurrences > 1 ? count(occurrences, noun) : `this ${noun === "booking" ? "time" : noun}`}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </div>
  )
}
