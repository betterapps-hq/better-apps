import { Button, Card, CardAction, CardContent, CardDescription, CardHeader } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { CopyIcon, PencilIcon } from "lucide-react"
import { z } from "zod"
import { ClassDateCard } from "../../classes/ClassDateCard"
import { ClassDatesTable } from "../../classes/ClassDatesTable"
import { PageHeader } from "../../components/PageHeader"
import { RecordFiles } from "../../files/RecordFiles"
import { copyText } from "../../lib/copyText"
import { dateOf, formatTimes } from "../../lib/dates"
import { atPlace, describeWeekdays, firstName, placeName } from "../../lib/words"
import { subjectTypes } from "../../scheduling/feature"
import { getClass } from "../../scheduling/host.functions"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/classes/$id/")({
  validateSearch: z.object({
    /** The date that's open. The next one without it. */
    date: z.string().optional().catch(undefined)
  }),
  loader: ({ params: { id } }) => getClass({ data: { id } }),
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Class"} | Better Booking` }] }),
  component: ClassPage
})

function ClassPage() {
  const series = Route.useLoaderData()
  const search = Route.useSearch()
  const { people } = useViewer()
  const { id, title, dates, now, hostId, location, canEdit, address } = series
  const [first] = dates
  const host = firstName(people.find((person) => person.id === hostId)?.name ?? "someone who left")
  const open =
    dates.find(({ start }) => dateOf(start) === search.date) ??
    dates.find(({ end, isCancelled }) => end > now && !isCancelled) ??
    first

  return (
    <>
      <PageHeader
        title={title}
        about={`${
          first ? `${describeWeekdays(dates.map(({ start }) => start))}, ${formatTimes(first.start, first.end)}, ` : ""
        }with ${host} ${atPlace(placeName(location))}`}
      >
        <Button variant="outline" onClick={() => void copyText(address, "Link")}>
          <CopyIcon />
          Copy link
        </Button>
        {canEdit && (
          <Button variant="outline" nativeButton={false} render={<Link to="/classes/$id/edit" params={{ id }} />}>
            <PencilIcon />
            Edit
          </Button>
        )}
      </PageHeader>
      <div className="columns class-columns">
        <ClassDatesTable key={id} series={series} openDateId={open?.id} />
        <div className="stack gap-6">
          {open && <ClassDateCard series={series} date={open} />}
          <RecordFiles subjectType={subjectTypes.class} subjectId={id} canChange={canEdit} addLabel="Add">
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
