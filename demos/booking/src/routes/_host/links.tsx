import type { ShortLink } from "@better-apps/short-links/react"
import { Button } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { DataTable, type Column } from "../../components/DataTable"
import { PageHeader } from "../../components/PageHeader"
import { StatusBadge } from "../../components/StatusBadge"
import { shownAddress } from "../../lib/words"
import { LinkActions } from "../../links/LinkActions"
import { sharedOnOf } from "../../links/linkCode"
import { LinkDialog } from "../../links/LinkDialog"
import { useStudioLinks } from "../../links/useStudioLinks"
import { getLinkTargets } from "../../scheduling/host.functions"
import { useViewer } from "../../session/useViewer"

export const Route = createFileRoute("/_host/links")({
  loader: () => getLinkTargets(),
  head: () => ({ meta: [{ title: "Links | Better Booking" }] }),
  component: LinksPage
})

const columns: Column[] = [
  { title: "Link", width: 330 },
  { title: "Goes to", width: 166 },
  { title: "Shared on", width: 166 },
  { title: "Clicks", width: 86, align: "end" },
  { title: "Booked", width: 86, align: "end" },
  { title: "Actions", align: "end", isTitleHidden: true }
]

function LinksPage() {
  const { targets, bookings, address } = Route.useLoaderData()
  const { links, state, error, cursor, loadMore, client } = useStudioLinks()
  const { id: viewerId, isManager } = useViewer()
  const [editing, setEditing] = useState<ShortLink | "new" | null>(null)
  const titleOf = (link: ShortLink) =>
    link.target.type === "subject"
      ? (targets.find(({ id }) => id === (link.target.type === "subject" && link.target.subjectId))?.title ??
        "Something deleted")
      : link.target.url
  const empty = {
    idle: "Loading links",
    loading: "Loading links",
    ready: "No links yet. Make one for each place you share.",
    error: error?.message ?? "The links didn’t load. Reload the page to try again."
  }[state]

  return (
    <>
      <PageHeader title="Links" about="Short links to your booking pages, and what came from each">
        <Button onClick={() => setEditing("new")} disabled={!targets.length}>
          <PlusIcon />
          New link
        </Button>
      </PageHeader>
      <DataTable
        label="Links"
        columns={columns}
        empty={empty}
        rows={links.map((link) => ({
          id: link.id,
          cells: [
            <span key="link" className="mono link-address">
              <span>
                {link.shortUrl && shownAddress(new URL(link.shortUrl).origin)}
                <wbr />
                /s/{link.code}
              </span>
              {!link.enabled && <StatusBadge tone="neutral">Off</StatusBadge>}
            </span>,
            titleOf(link),
            sharedOnOf(link.metadata),
            <span key="clicks" className="number">
              {link.clicks} <span className="phone-only">{link.clicks === 1 ? "click" : "clicks"}</span>
            </span>,
            <span key="booked" className="number">
              {bookings[link.code ?? ""] ?? 0} <span className="phone-only">booked</span>
            </span>,
            <LinkActions
              key="actions"
              link={link}
              client={client}
              canChange={isManager || link.createdBy === viewerId}
              onEdit={() => setEditing(link)}
            />
          ]
        }))}
      />
      {cursor && (
        <div>
          <Button variant="outline" onClick={() => void loadMore()}>
            Show more
          </Button>
        </div>
      )}
      {editing && (
        <LinkDialog
          link={editing === "new" ? null : editing}
          client={client}
          targets={targets}
          address={address}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
