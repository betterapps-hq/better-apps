import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { z } from "zod"
import { LoadError } from "../../components/LoadError"
import { PageSkeleton } from "../../components/PageSkeleton"
import { announce } from "../../lib/announce"
import { hostNames } from "../../lib/hosts"
import { useBooking, type BookingEvent } from "../../lib/scheduling"
import { useNow } from "../../lib/useNow"
import { useRefusal } from "../../lib/useRefusal"
import { BookingFiles, ClassFiles } from "../../myBookings/BookingFiles"
import { confirmCancel, confirmLeave } from "../../myBookings/confirmations"
import { MoveMyDateDialog } from "../../myBookings/MoveMyDateDialog"
import { MyDates } from "../../myBookings/MyDates"
import { MyNotices } from "../../myBookings/MyNotices"
import { pageTitle } from "../../site/pageTitle"
import { getBookingPage } from "../../site/site.functions"
import { SiteTitle } from "../../site/SiteTitle"
import { GuestTimeZone } from "../../timeZones/GuestTimeZone"
import { useGuestTimeZone } from "../../timeZones/useGuestTimeZone"

export const Route = createFileRoute("/book/$org/bookings/$id")({
  validateSearch: z.object({
    /** Whether they just booked it. */
    isNew: z.boolean().optional().catch(undefined)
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
  const { isNew = false } = Route.useSearch()
  const { key, title, handouts, canAddFiles } = Route.useLoaderData()
  const router = useRouter()
  const { timeZone } = useGuestTimeZone()
  const now = useNow()
  const open = useBooking({ bookingId, key })
  const { booking, events, viewer, state, error, writeError } = open
  const [moving, setMoving] = useState<BookingEvent | null>(null)
  // The dialog says itself why a move was refused.
  useRefusal(moving ? null : writeError)
  const [first] = events
  if (!booking || !first) {
    return (
      <div className="my-bookings">
        <SiteTitle title={title} about="Your booking" />
        {state === "error" ? <LoadError error={error} onRetry={open.refresh} /> : <PageSkeleton />}
      </div>
    )
  }

  // With one date, its own button is enough. A class that's booked as a whole has none on its dates.
  const canCancelAll = first.bookedAsWhole || events.filter(({ canCancel }) => canCancel).length > 1
  const isWaiting = booking.status === "waitlisted"
  const place = first.location ?? first.data?.place
  const wholeLabel = isWaiting ? "Leave the waitlist" : "Leave the class"

  async function cancelAll() {
    const isSure = isWaiting
      ? await confirmLeave(first!.title)
      : await confirmCancel("every date that’s left", "They open up for other people.")
    if (isSure && (await open.cancel())) {
      announce("Cancelled")
    }
  }

  return (
    <div className="my-bookings">
      <SiteTitle title={first.title} about={`With ${hostNames(first.hosts)}.${place ? ` ${place}.` : ""}`} />
      <MyNotices
        open={open}
        isNew={isNew}
        now={now}
        timeZone={timeZone}
        onMove={setMoving}
        onSeat={() => router.invalidate()}
      />
      <div className="stack gap-3">
        <GuestTimeZone />
        <MyDates open={open} now={now} timeZone={timeZone} onMove={setMoving} />
        {viewer.canCancel && canCancelAll && (
          <div>
            <Button variant="outline" size="sm" aria-disabled={open.isPending()} onClick={() => void cancelAll()}>
              {first.bookedAsWhole ? wholeLabel : "Cancel every date that’s left"}
            </Button>
          </div>
        )}
      </div>
      {handouts && <ClassFiles files={handouts} />}
      {first.eventTypeId !== null && (
        <BookingFiles bookingId={bookingId} userId={booking.userId} hosts={first.hosts} canAddFiles={canAddFiles} />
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
