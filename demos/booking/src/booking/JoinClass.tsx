import { Card, CardContent, CardFooter, CardHeader } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { getRouteApi } from "@tanstack/react-router"
import { useState } from "react"
import { checkEmail, checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { formatShortDate, formatSpan } from "../lib/dates"
import { hostNames } from "../lib/hosts"
import { useEvent, useEvents, useSeries } from "../lib/scheduling"
import { useAction } from "../lib/useAction"
import { whyNotBook } from "../lib/whyNotBook"
import { describeRoom } from "../locations/describeRoom"
import { startGuestSession } from "../session/guestSession"
import type { BookableClass } from "../site/site.functions"
import { SiteTitle } from "../site/SiteTitle"
import { useSitePlaces } from "../site/useSitePlaces"
import { useGuestTimeZone } from "../timeZones/useGuestTimeZone"
import { ClassDates, everyDate } from "./ClassDates"

const route = getRouteApi("/book/$org/$slug")

interface JoinClassProps {
  series: BookableClass
  /** Its room's, when everyone can know. */
  address: string | null
}

/** Signs someone up for a class: for one of its dates, or for all of them. */
export function JoinClass({ series: loaded, address }: JoinClassProps) {
  const { id, orgId, title, description, location, bookedAsWhole, hosts, metadata, firstStartTime, lastStartTime } =
    loaded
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

  const room = useSitePlaces().roomOf(loaded)
  const where = room
    ? `In ${describeRoom({ ...room, location: { ...room.location, address: address ?? "" } })}`
    : location
  const isClosed = place.state === "ready" && !place.viewer.canBook && !place.viewer.canJoinWaitlist
  return (
    <>
      <SiteTitle
        title={title}
        about={`${formatSpan(firstStartTime, lastStartTime, timeZone)}, with ${hostNames(hosts)}.${where ? ` ${where}.` : ""}`}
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
              <InputField
                form={form}
                name="name"
                label="Name"
                autoComplete="name"
                required
                validators={{ onSubmit: checkGiven("Enter your name.") }}
                maxLength={100}
              />
              <InputField
                form={form}
                name="email"
                label="Email"
                type="email"
                autoComplete="email"
                required
                maxLength={200}
                validators={{ onSubmit: checkGiven("Enter your email.", checkEmail) }}
              />
              {metadata?.question && <InputField form={form} name="answer" label={metadata.question} maxLength={500} />}
              {isClosed && <p className="muted">{whyNotBook(place.viewer.cannotBookReason)}.</p>}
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
