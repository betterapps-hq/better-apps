import { Card, CardContent, CardFooter, CardHeader } from "@buildkitgg/shadcn"
import { getRouteApi } from "@tanstack/react-router"
import { useState } from "react"
import { useAppForm } from "../forms/useAppForm"
import { formatShortDate, formatSpan } from "../lib/dates"
import { hostNames } from "../lib/hosts"
import { useEvent, useEvents, useSeries } from "../lib/scheduling"
import { useAction } from "../lib/useAction"
import { startGuestSession } from "../session/guestSession"
import type { BookableClass } from "../site/site.functions"
import { SiteTitle } from "../site/SiteTitle"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import { ClassDates, everyDate } from "./ClassDates"

const route = getRouteApi("/book/$org/$slug")

/** Signs someone up for a class: for one of its dates, or for all of them. */
export function JoinClass({ series: loaded }: { series: BookableClass }) {
  const { id, orgId, title, description, bookedAsWhole, hosts, data, firstStartTime, lastStartTime } = loaded
  const { org } = route.useParams()
  const { via } = route.useSearch()
  const navigate = route.useNavigate()
  const { timeZone } = useGuestTimeZone()
  const session = useAction()
  const [picked, setPicked] = useState<string | null>(bookedAsWhole ? everyDate : null)
  const series = useSeries(id)
  const dates = useEvents({ orgId: orgId ?? undefined, seriesId: id, limit: 12 })
  const isEvery = picked === everyDate
  const date = useEvent(isEvery ? null : picked)
  const { waitlist } = series.series ?? loaded
  const place = isEvery ? series : date
  const isWaiting = !place.viewer.canBook && place.viewer.canJoinWaitlist

  const form = useAppForm({
    defaultValues: { name: "", email: "", answer: "" },
    onSubmit: async ({ value: { name, email, answer } }) => {
      if (!(await session.run(startGuestSession))) {
        return
      }
      const booked = await place.book({
        name,
        email,
        timeZone,
        waitlist: waitlist !== null,
        // Without a waitlist, someone who wants every date gets the ones with a seat.
        ...(isEvery && !bookedAsWhole && !waitlist ? { skipTaken: true } : {}),
        additionalFields: { answer: answer || undefined, via }
      })
      if (booked) {
        await navigate({
          to: "/book/$org/bookings/$id",
          params: { org, id: booked.booking.id },
          search: { isNew: true }
        })
      }
    }
  })

  function describeButton(): string {
    if (!picked) {
      return "Pick a date first"
    }
    if (isEvery) {
      const whole = bookedAsWhole ? "the whole class" : "every date"
      return isWaiting ? "Join the waitlist" : `Sign up for ${whole}`
    }
    const day = date.event && ` for ${formatShortDate(date.event.startTime, timeZone)}`
    return `${isWaiting ? "Join the waitlist" : "Sign up"}${day ?? ""}`
  }

  const isClosed = place.state === "ready" && !place.viewer.canBook && !place.viewer.canJoinWaitlist
  const seatsLeft = isEvery ? series.series?.seatsLeft : date.event?.seatsLeft
  const whyNot = seatsLeft === 0 ? "This is full." : "Sign-up isn’t open."
  return (
    <>
      <SiteTitle
        title={title}
        about={`${formatSpan(firstStartTime, lastStartTime, timeZone)}, with ${hostNames(hosts)}.`}
      />
      {description && <p>{description}</p>}
      <form.AppForm>
        <form.Form className="columns join-columns">
          <ClassDates series={series.series ?? loaded} dates={dates} picked={picked} onPick={setPicked} />
          <Card>
            <CardHeader>
              <h2>Your details</h2>
            </CardHeader>
            <CardContent className="stack gap-6">
              <form.AppField name="name">
                {({ Text }) => <Text label="Name" name="name" autoComplete="name" required maxLength={100} />}
              </form.AppField>
              <form.AppField name="email">
                {({ Text }) => (
                  <Text label="Email" name="email" type="email" autoComplete="email" required maxLength={200} />
                )}
              </form.AppField>
              {data?.question && (
                <form.AppField name="answer">
                  {({ Text }) => <Text label={data.question} maxLength={500} />}
                </form.AppField>
              )}
              {isClosed && <p className="muted">{place.viewer.bookingId ? "You’ve signed up for this." : whyNot}</p>}
              <form.Refusal error={session.writeError ?? place.writeError} />
            </CardContent>
            <CardFooter className="site-footer">
              <form.Submit busy="Signing up" isDisabled={!picked || isClosed}>
                {describeButton()}
              </form.Submit>
            </CardFooter>
          </Card>
        </form.Form>
      </form.AppForm>
    </>
  )
}
