import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { z } from "zod"
import { LoadError } from "../../components/LoadError"
import { PageSkeleton } from "../../components/PageSkeleton"
import { announce } from "../../lib/announce"
import { useBooking, type BookingEvent } from "../../lib/scheduling"
import { useNow } from "../../lib/useNow"
import { useRefusal } from "../../lib/useRefusal"
import { BookingFiles, ClassFiles } from "../../myBookings/BookingFiles"
import { confirmCancel, confirmLeave } from "../../myBookings/confirmations"
import { MoveMyDateDialog } from "../../myBookings/MoveMyDateDialog"
import { MyDate } from "../../myBookings/MyDate"
import { MyDates } from "../../myBookings/MyDates"
import { MyNotices } from "../../myBookings/MyNotices"
import { describeDates, usualRoomId } from "../../myBookings/myRooms"
import { pageTitle } from "../../site/pageTitle"
import { getBookingPage } from "../../site/site.functions"
import { SiteTitle } from "../../site/SiteTitle"
import { useSitePlaces } from "../../site/useSitePlaces"
import { GuestTimeZone } from "../../timeZones/GuestTimeZone"
import { useGuestTimeZone } from "../../timeZones/useGuestTimeZone"

export const Route = createFileRoute("/book/$org/bookings/$id")({
  validateSearch: z.object({
    /** Whether they just booked it. */
    isNew: z.boolean().optional().catch(undefined),
    /** The date that's open, or their next one when absent. */
    date: z.string().max(200).optional().catch(undefined)
  }),
  // The link in an email has the booking's key after a `#`, which only the browser sees.
  ssr: false,
  loader: async ({ params: { id: bookingId }, location }) => {
    const key = new URLSearchParams(location.hash).get("key") ?? undefined
    return { key, ...(await getBookingPage({ data: { bookingId, key } })) }
  },
  pendingComponent: PageSkeleton,
  head: ({ loaderData, matches }) => ({ meta: [pageTitle(loaderData?.title ?? "Your booking", matches)] }),
  component: MyBookingPage
})

function MyBookingPage() {
  const { id: bookingId } = Route.useParams()
  const { isNew = false, date } = Route.useSearch()
  const { key, title, places, handouts, canAddFiles } = Route.useLoaderData()
  const { roomOf } = useSitePlaces()
  const router = useRouter()
  const { timeZone } = useGuestTimeZone()
  const now = useNow()
  const open = useBooking({ bookingId, key })
  const { booking, events, viewer, state, writeError } = open
  const [moving, setMoving] = useState<BookingEvent | null>(null)
  // The dialog says itself why a move was refused.
  useRefusal(moving ? null : writeError)
  // A date can move to a room whose address isn't here yet.
  const isPlaceMissing = events.some((event) => {
    const room = roomOf(event)
    return room && !places[room.id]
  })
  useEffect(() => {
    if (isPlaceMissing) {
      void router.invalidate()
    }
  }, [isPlaceMissing, router])
  const [first] = events
  if (!booking || !first) {
    return (
      <div className="my-bookings">
        <SiteTitle title={title} about="Your booking" />
        {state === "error" ? <LoadError of={open} /> : <PageSkeleton />}
      </div>
    )
  }

  // With one date, its own button is enough. A class that's booked as a whole has none on its dates.
  const canCancelAll = first.bookedAsWhole || events.filter(({ canCancel }) => canCancel).length > 1
  const isWaiting = booking.status === "waitlisted"
  const wholeLabel = isWaiting ? "Leave the waitlist" : "Leave the class"

  async function cancelAll() {
    const isSure = isWaiting
      ? await confirmLeave(first!.title)
      : await confirmCancel("every date that’s left", "They open up for other people.")
    if (isSure && (await open.cancel())) {
      announce("Cancelled")
    }
  }

  const isAhead = ({ endTime, status }: BookingEvent) =>
    new Date(endTime) > now && status !== "cancelled" && status !== "declined"
  const picked = events.find(({ id }) => id === date) ?? events.find(isAhead) ?? events.at(-1)!
  const room = roomOf(picked)
  const usualId = usualRoomId(events)
  const usual = events.map(roomOf).find((each) => each?.id === usualId)

  return (
    <div className="my-booking" data-many={events.length > 1 || undefined}>
      <SiteTitle title={first.title} about={describeDates(events, timeZone)} />
      <div className="my-booking-main">
        <MyNotices
          open={open}
          isNew={isNew}
          now={now}
          timeZone={timeZone}
          onMove={setMoving}
          onSeat={() => router.invalidate()}
        />
        <MyDate
          event={picked}
          open={open}
          room={room}
          place={room && places[room.id]}
          usual={room?.id === usual?.id ? undefined : usual}
          now={now}
          timeZone={timeZone}
          onMove={() => setMoving(picked)}
        />
      </div>
      <div className="my-booking-side">
        {events.length > 1 && (
          <MyDates
            events={events}
            pickedId={picked.id}
            roomOf={roomOf}
            usualId={usualId}
            now={now}
            timeZone={timeZone}
          />
        )}
        <GuestTimeZone />
        {viewer.canCancel && canCancelAll && (
          <div>
            <Button variant="outline" size="sm" aria-disabled={open.isPending()} onClick={() => void cancelAll()}>
              {first.bookedAsWhole ? wholeLabel : "Cancel every date that’s left"}
            </Button>
          </div>
        )}
      </div>
      {(handouts || first.eventTypeId !== null) && (
        <div className="my-booking-files">
          {handouts && <ClassFiles files={handouts} />}
          {first.eventTypeId !== null && (
            <BookingFiles bookingId={bookingId} userId={booking.userId} hosts={first.hosts} canAddFiles={canAddFiles} />
          )}
        </div>
      )}
      {moving && (
        <MoveMyDateDialog
          event={moving}
          open={open}
          bookingKey={key}
          timeZone={timeZone}
          onClose={() => setMoving(null)}
        />
      )}
    </div>
  )
}
