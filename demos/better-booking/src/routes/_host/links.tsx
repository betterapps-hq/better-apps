import type { ShortLink } from "@better-apps/short-links/react"
import { Button } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { DataTable, type Column } from "../../components/DataTable"
import { LoadError } from "../../components/LoadError"
import { PageHeader } from "../../components/PageHeader"
import { StatusBadge } from "../../components/StatusBadge"
import { shownAddress } from "../../lib/words"
import { LinkActions } from "../../links/LinkActions"
import { LinkDialog } from "../../links/LinkDialog"
import { sharedOnOf } from "../../links/linkNotes"
import { getLinkOrigin } from "../../links/links.functions"
import { useLinkTargets } from "../../links/useLinkTargets"
import { useStudioLinks } from "../../links/useStudioLinks"

export const Route = createFileRoute("/_host/links")({
  loader: () => getLinkOrigin(),
  head: () => ({ meta: [{ title: "Links | Better Booking" }] }),
  component: LinksPage
})

const columns: Column[] = [
  { title: "Link", width: 330 },
  { title: "Goes to", width: 166 },
  { title: "Shared on", width: 166 },
  { title: "Clicks", width: 86, align: "end" },
  { title: "Bookings", width: 130 },
  { title: "Actions", width: 112, align: "end", isTitleHidden: true }
]

function LinksPage() {
  const origin = Route.useLoaderData()
  const targets = useLinkTargets()
  const list = useStudioLinks()
  const { links, state, cursor, loadMore, client } = list
  const [editing, setEditing] = useState<ShortLink | "new" | null>(null)
  const titleOf = ({ target }: ShortLink) =>
    target.type === "subject"
      ? (targets.find(({ subjectId }) => subjectId === target.subjectId)?.title ?? "Something that’s over")
      : target.url

  return (
    <>
      <PageHeader title="Links" about="Short links to your booking pages, and what came from each">
        <Button onClick={() => setEditing("new")} disabled={!targets.length}>
          <PlusIcon />
          New link
        </Button>
      </PageHeader>
      {state === "error" ? (
        <LoadError of={list} />
      ) : (
        <DataTable
          label="Links"
          columns={columns}
          empty={state === "ready" ? "No links yet. Make one for each place you share." : "Loading links"}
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
                {link.clicks} <span className="card-only">{link.clicks === 1 ? "click" : "clicks"}</span>
              </span>,
              <Link key="bookings" to="/bookings" search={{ via: link.code ?? undefined }} className="text-link">
                See bookings<span className="visually-hidden"> from /s/{link.code}</span>
              </Link>,
              <LinkActions key="actions" link={link} client={client} onEdit={() => setEditing(link)} />
            ]
          }))}
        />
      )}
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
          origin={origin}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
