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
import { ListFilterIcon, PlusIcon, XIcon } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { BookingSheet } from "../../bookings/BookingSheet"
import { BookingsTable } from "../../bookings/BookingsTable"
import { bookingTabs } from "../../bookings/bookingTabs"
import { NewBookingDialog } from "../../bookings/NewBookingDialog"
import { SearchBox } from "../../bookings/SearchBox"
import { useToConfirm } from "../../bookings/useToConfirm"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { useBookings, useEventTypes } from "../../lib/scheduling"
import { useEveryPage } from "../../lib/useEveryPage"
import { useNow } from "../../lib/useNow"
import { useRefusal } from "../../lib/useRefusal"
import { useViewer } from "../../session/useViewer"
import { useHostTimeZone } from "../../timeZones/useHostTimeZone"

const searchSchema = z.object({
  tab: z.enum(["to-confirm", "past", "cancelled"]).optional().catch(undefined),
  /** Part of a guest's name or email address. */
  q: z.string().max(100).optional().catch(undefined),
  type: z.string().optional().catch(undefined),
  host: z.string().optional().catch(undefined),
  /** The code of the short link they came from. */
  via: z.string().optional().catch(undefined),
  /** The booking that's open. */
  booking: z.string().optional().catch(undefined)
})

type Search = z.infer<typeof searchSchema>

export const Route = createFileRoute("/_host/bookings")({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: "Bookings | Better Booking" }] }),
  component: BookingsPage
})

/**
 * Finds bookings by who made them, what they're for and where they came from. A class has its own page with its people,
 * so this has the bookings of event types, unless it's about everything that came from one link.
 */
function useFoundBookings({ q, type, host, via }: Search, tabId: string) {
  // When the page opened, so the list isn't asked for again each moment.
  const [openedAt] = useState(() => new Date().toISOString())
  const orgId = useViewer().organization.id
  const current = useEveryPage(useEventTypes({ orgId, limit: 100 }))
  const archived = useEveryPage(useEventTypes({ orgId, limit: 100, isArchived: true }))
  const isReady = [current, archived].every(({ state, hasMore }) => state === "ready" && !hasMore)
  const all = [...current.eventTypes, ...archived.eventTypes].map(({ id }) => id)
  // Scheduling takes up to 100 of them. Past that, the list has places in classes too.
  const appointments = all.length > 100 ? undefined : all
  const tab = bookingTabs.find(({ id }) => id === tabId)!
  const isLatestFirst = tabId === "past" || tabId === "cancelled"
  const list = useBookings(
    isReady
      ? {
          status: tab.status,
          search: q?.trim() || undefined,
          eventTypeId: type ?? (via === undefined ? appointments : undefined),
          hostId: host,
          additionalFields: via === undefined ? undefined : { via },
          ...(tabId === "past" ? { to: openedAt } : {}),
          ...(isLatestFirst ? { direction: "desc" as const } : {})
        }
      : null
  )
  return { list, tab, eventTypes: current.eventTypes, error: current.error ?? archived.error ?? list.error }
}

function BookingsPage() {
  const search = Route.useSearch()
  const { q, type = "", host = "", via, booking = null } = search
  const navigate = Route.useNavigate()
  const { people } = useViewer()
  const timeZone = useHostTimeZone()
  const now = useNow()
  const toConfirm = useToConfirm()
  const [isAdding, setAdding] = useState(false)
  const router = useRouter()
  const [adapter] = useState(() => createRouterAdapter(router))
  // Every address without a tab matches Upcoming, so it's compared last.
  const { activeTab = "upcoming", select } = useRouteTabs(adapter, {
    tabs: bookingTabs.toReversed().map(({ id }) => ({
      id,
      route: adapter.route({
        to: "/bookings",
        search: (previous: Search) => ({ ...previous, tab: id === "upcoming" ? undefined : id })
      })
    }))
  })
  const { list, tab, eventTypes, error } = useFoundBookings(search, activeTab)
  useRefusal(list.writeError)
  const isFiltered = Boolean(q?.trim() || type || host || via)
  const whyNone = isFiltered ? "Nobody matches. Try fewer filters." : tab.empty
  const filterBy = (changed: Partial<Search>) =>
    void navigate({ search: (previous) => ({ ...previous, ...changed }), replace: true })

  return (
    <>
      <PageHeader title="Bookings" about="Lessons and calls people have booked with you">
        <Button onClick={() => setAdding(true)}>
          <PlusIcon />
          New booking
        </Button>
      </PageHeader>
      <div className="bookings-toolbar">
        <Tabs value={activeTab} onValueChange={(id: typeof activeTab) => void select(id)}>
          <TabsList aria-label="Bookings">
            {bookingTabs.map(({ id, title }) => (
              <TabsTrigger key={id} value={id}>
                {title}
                {id === "to-confirm" && toConfirm && <Badge variant="secondary">{toConfirm}</Badge>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="row row-wrap push">
          {via !== undefined && (
            <Button variant="secondary" onClick={() => filterBy({ via: undefined })}>
              From /s/{via}
              <XIcon />
              <span className="visually-hidden">Show bookings from everywhere</span>
            </Button>
          )}
          <SearchBox label="Search people" words={q ?? ""} onSearch={(next) => filterBy({ q: next || undefined })} />
          <Filter
            title="Event type"
            all="All event types"
            items={eventTypes.map(({ id, title }) => ({ value: id, label: title }))}
            value={type}
            onChange={(next) => filterBy({ type: next || undefined })}
          />
          <Filter
            title="Host"
            all="All hosts"
            items={people.map(({ id, name }) => ({ value: id, label: name }))}
            value={host}
            onChange={(next) => filterBy({ host: next || undefined })}
          />
        </div>
      </div>
      {error ? (
        <LoadError error={error} onRetry={list.refresh} />
      ) : (
        <BookingsTable
          list={list}
          now={now}
          timeZone={timeZone}
          empty={list.state === "ready" ? whyNone : "Loading bookings"}
          openId={booking}
        />
      )}
      {list.hasMore && (
        <div>
          <Button variant="outline" onClick={() => void list.loadMore()}>
            Show more
          </Button>
        </div>
      )}
      <BookingSheet
        bookingId={booking}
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
