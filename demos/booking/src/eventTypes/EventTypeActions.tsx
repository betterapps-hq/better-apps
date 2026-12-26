import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { announce } from "../lib/announce"
import type { EventTypeEntry, useEventTypes } from "../lib/scheduling"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { PageActions } from "./PageActions"

interface EventTypeActionsProps {
  eventType: EventTypeEntry
  list: ReturnType<typeof useEventTypes>
}

/** What there is to do with an event type in the list. */
export function EventTypeActions({ eventType, list }: EventTypeActionsProps) {
  const { id, title, isPublic, isArchived, metadata, viewer } = eventType
  const { site } = useViewer().organization

  async function archive() {
    const confirmed = await modals.confirm({
      title: `Archive ${title}?`,
      description: "Nobody can book it anymore. What’s booked already stays.",
      confirmLabel: "Archive",
      cancelLabel: "Keep it"
    })
    if (confirmed && (await list.update(eventType, { isArchived: true }))) {
      announce(`${title} is archived`)
    }
  }

  async function restore() {
    if (await list.update(eventType, { isArchived: false })) {
      announce(`${title} is back`)
    }
  }

  if (isArchived) {
    return (
      viewer.canManage && (
        <Button variant="outline" size="sm" aria-disabled={list.isPending(id)} onClick={() => void restore()}>
          Restore
        </Button>
      )
    )
  }
  return (
    <PageActions
      title={title}
      address={`${site}/${metadata.slug}`}
      isPublic={isPublic}
      canManage={viewer.canManage}
      isPending={list.isPending(id)}
      onTurn={async (next) => (await list.update(eventType, { isPublic: next })) !== null}
      edit={<Link to="/event-types/$id" params={{ id }} />}
      endLabel="Archive"
      onEnd={() => void archive()}
    />
  )
}
