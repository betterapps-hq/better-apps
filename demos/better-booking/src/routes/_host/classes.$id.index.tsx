import { Button, Card, CardAction, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { addMinutes } from "date-fns"
import { CopyIcon, PencilIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { ClassDateCard } from "../../classes/ClassDateCard"
import { ClassDates } from "../../classes/ClassDates"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { PageSkeleton } from "../../components/PageSkeleton"
import { handoutsType } from "../../files/handoutsType"
import { RecordFiles } from "../../files/RecordFiles"
import { copyText } from "../../lib/copyText"
import { formatSpan, formatTimes } from "../../lib/dates"
import { useEvents, useSeries, type Series } from "../../lib/scheduling"
import { getClassTitle } from "../../lib/titles.functions"
import { useNow } from "../../lib/useNow"
import { joinNames } from "../../lib/words"
import { roomAt } from "../../locations/roomNames"
import { useLocations, type PlacedRoom } from "../../locations/useLocations"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/classes/$id/")({
  validateSearch: z.object({
    /** The id of the date that's open. The next one without it. */
    date: z.string().optional().catch(undefined)
  }),
  // Another class starts over, with its own next date.
  remountDeps: ({ params }) => params,
  loader: ({ params: { id } }) => getClassTitle({ data: { id } }),
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData ?? "Class"} | Better Booking` }] }),
  component: ClassPage
})

/** Such as "Jan 12 to Mar 11, 6:00 to 7:30 PM, with Grace Hopper in the Hall at The Annex". */
function describe(series: Series, room: PlacedRoom | undefined): string {
  const { firstStartTime, lastStartTime, startTime, durationMinutes, timeZone, hosts } = series
  const endTime = addMinutes(startTime, durationMinutes)
  const names = joinNames(hosts.map(({ name }) => name ?? "someone who left"))
  return `${formatSpan(firstStartTime, lastStartTime, timeZone)}, ${formatTimes(startTime, endTime, timeZone)}, with ${names}${room ? ` in ${roomAt(room)}` : ""}`
}

function ClassPage() {
  const { id } = Route.useParams()
  const { date } = Route.useSearch()
  const title = Route.useLoaderData()
  const { site } = useViewer().organization
  const { rooms, roomOf } = useLocations()
  const now = useNow()
  // When the page opened, so the lists aren't asked for again each moment.
  const [openedAt] = useState(() => new Date().toISOString())
  const open = useSeries(id)
  const { series, viewer, state } = open
  const shown = { seriesId: id, status: ["scheduled", "cancelled"], limit: 12 } as const
  const ahead = useEvents({ ...shown, from: openedAt })
  const past = useEvents({ ...shown, to: openedAt, direction: "desc" })
  // The next date when the page opened. It stays open while a host cancels or moves it, until they pick another.
  const [nextId, setNextId] = useState<string | null>(null)
  const next =
    ahead.state === "ready" ? (ahead.events.find(({ status }) => status === "scheduled") ?? past.events[0]) : undefined
  if (nextId === null && next) {
    setNextId(next.id)
  }
  if (!series) {
    return (
      <>
        <PageHeader title={title} />
        {state === "error" ? <LoadError of={[open, ahead, past]} /> : <PageSkeleton />}
      </>
    )
  }
  const openId = date ?? nextId
  // Colleagues aren't told where it is until everyone is, so for them it isn't that nobody picked a room.
  const hasRooms = rooms.length > 0 && (viewer.canManage || series.isLocationPublic)
  return (
    <>
      <PageHeader title={series.title} about={describe(series, roomOf(series))}>
        <Button variant="outline" onClick={() => void copyText(`${site}/${series.metadata?.slug}`, "Link")}>
          <CopyIcon />
          Copy link
        </Button>
        {viewer.canManage && (
          <Button variant="outline" nativeButton={false} render={<Link to="/classes/$id/edit" params={{ id }} />}>
            <PencilIcon />
            Edit
          </Button>
        )}
      </PageHeader>
      <div className="columns class-columns" data-rooms={hasRooms || undefined}>
        <ClassDates series={series} ahead={ahead} past={past} now={now} openId={openId} hasRooms={hasRooms} />
        <div id="date" className="stack gap-6">
          {openId && (
            <ClassDateCard
              key={openId}
              dateId={openId}
              waitingForClass={series.bookedAsWhole ? (series.waitlisted ?? 0) : null}
              now={now}
            />
          )}
          <RecordFiles subjectType={handoutsType} subjectId={id} canChange={viewer.canManage} addLabel="Add">
            {({ add, list }) => (
              <Card>
                <CardHeader>
                  <h2>Files</h2>
                  <CardDescription>Everyone in the class can open these</CardDescription>
                  {add && <CardAction>{add}</CardAction>}
                </CardHeader>
                <CardContent>{list}</CardContent>
              </Card>
            )}
          </RecordFiles>
        </div>
      </div>
    </>
  )
}
