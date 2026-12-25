import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
  TabsTrigger
} from "@buildkitgg/shadcn"
import { createRouterAdapter, useRouteTabs } from "@buildkitgg/tanstack-router"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { ListFilterIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { BookingSheet } from "../../bookings/BookingSheet"
import { BookingsTable } from "../../bookings/BookingsTable"
import { NewBookingDialog } from "../../bookings/NewBookingDialog"
import { SearchBox } from "../../bookings/SearchBox"
import { PageHeader } from "../../components/PageHeader"
import { getBooking, listBookings, type BookingRow } from "../../scheduling/host.functions"
import { useViewer } from "../../session/useViewer"

const tabs = [
  { id: "upcoming", title: "Upcoming" },
  { id: "to-confirm", title: "To confirm" },
  { id: "past", title: "Past" },
  { id: "cancelled", title: "Cancelled" }
] as const
type TabId = (typeof tabs)[number]["id"]

const searchSchema = z.object({
  tab: z.enum(["to-confirm", "past", "cancelled"]).optional().catch(undefined),
  /** Part of a guest's name or email address. */
  q: z.string().max(100).optional().catch(undefined),
  type: z.string().optional().catch(undefined),
  host: z.string().optional().catch(undefined),
  /** The booking that's open. */
  booking: z.string().optional().catch(undefined)
})

type Search = z.infer<typeof searchSchema>

export const Route = createFileRoute("/_host/bookings")({
  validateSearch: searchSchema,
  loaderDeps: ({ search: { booking } }) => ({ booking }),
  loader: async ({ deps: { booking } }) => {
    const [list, open] = await Promise.all([
      listBookings(),
      booking === undefined ? null : getBooking({ data: { id: booking } })
    ])
    return { ...list, open }
  },
  head: () => ({ meta: [{ title: "Bookings | Better Booking" }] }),
  component: BookingsPage
})

/** Which tab a booked date is under. */
function tabOf({ status, end }: BookingRow, now: string): TabId {
  if (status === "cancelled" || status === "declined") {
    return "cancelled"
  }
  return end <= now ? "past" : "upcoming"
}

const empty: Record<TabId, string> = {
  upcoming: "Nothing booked yet. Share a link to your booking page to get your first one.",
  "to-confirm": "No requests waiting for you.",
  past: "Nothing here yet.",
  cancelled: "Nothing cancelled."
}

function BookingsPage() {
  const { now, rows, eventTypes, open } = Route.useLoaderData()
  const { q = "", type = "", host = "" } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { people, toConfirm } = useViewer()
  const [isAdding, setAdding] = useState(false)
  const router = useRouter()
  const [adapter] = useState(() => createRouterAdapter(router))
  // Every address without a tab matches Upcoming, so it's compared last.
  const { activeTab = "upcoming", select } = useRouteTabs(adapter, {
    tabs: tabs.toReversed().map(({ id }) => ({
      id,
      route: adapter.route({
        to: "/bookings",
        search: (previous: Search) => ({ ...previous, tab: id === "upcoming" ? undefined : id })
      })
    }))
  })

  const words = q.trim().toLowerCase()
  const shown = rows.filter(
    (row) =>
      (activeTab === "to-confirm" ? row.status === "pending" && row.end > now : tabOf(row, now) === activeTab) &&
      (!type || row.itemId === type) &&
      (!host || row.hostIds.includes(host)) &&
      (!words || `${row.name} ${row.email}`.toLowerCase().includes(words))
  )
  const isFiltered = Boolean(words || type || host)

  return (
    <>
      <PageHeader title="Bookings" about="Lessons and calls people have booked with you">
        <Button onClick={() => setAdding(true)}>
          <PlusIcon />
          New booking
        </Button>
      </PageHeader>
      <div className="bookings-toolbar">
        <Tabs value={activeTab} onValueChange={(id: TabId) => void select(id)}>
          <TabsList aria-label="Bookings">
            {tabs.map(({ id, title }) => (
              <TabsTrigger key={id} value={id}>
                {title}
                {id === "to-confirm" && toConfirm > 0 && <Badge variant="secondary">{toConfirm}</Badge>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="row push">
          <SearchBox
            label="Search people"
            words={q}
            onSearch={(next) =>
              void navigate({ search: (previous) => ({ ...previous, q: next || undefined }), replace: true })
            }
          />
          <Filter
            title="Event type"
            all="All event types"
            items={eventTypes.map(({ id, title }) => ({ value: id, label: title }))}
            value={type}
            onChange={(next) =>
              void navigate({ search: (previous) => ({ ...previous, type: next || undefined }), replace: true })
            }
          />
          <Filter
            title="Host"
            all="All hosts"
            items={people.map(({ id, name }) => ({ value: id, label: name }))}
            value={host}
            onChange={(next) =>
              void navigate({ search: (previous) => ({ ...previous, host: next || undefined }), replace: true })
            }
          />
        </div>
      </div>
      <BookingsTable
        rows={activeTab === "past" || activeTab === "cancelled" ? shown.toReversed() : shown}
        now={now}
        empty={isFiltered ? "Nobody matches. Try fewer filters." : empty[activeTab]}
        openId={open?.id ?? null}
      />
      <BookingSheet
        booking={open}
        onClose={() =>
          void navigate({ search: (previous) => ({ ...previous, booking: undefined }), resetScroll: false })
        }
      />
      <NewBookingDialog isOpen={isAdding} onClose={() => setAdding(false)} />
    </>
  )
}

interface FilterProps {
  title: string
  /** What no filter is called, such as "All hosts". */
  all: string
  items: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}

function Filter({ title, all, items, value, onChange }: FilterProps) {
  const chosen = items.find((item) => item.value === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            aria-label={chosen ? `${title}: ${chosen.label}` : `Filter by ${title.toLowerCase()}`}
          />
        }
      >
        <ListFilterIcon />
        {chosen?.label ?? title}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(String(next))}>
          <DropdownMenuRadioItem value="">{all}</DropdownMenuRadioItem>
          {items.map((item) => (
            <DropdownMenuRadioItem key={item.value} value={item.value}>
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
