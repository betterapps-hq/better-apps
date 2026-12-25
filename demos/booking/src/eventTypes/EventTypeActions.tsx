import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { announce } from "../lib/announce"
import { useEventType, type EventType } from "../lib/scheduling"
import { useRefusal } from "../lib/useRefusal"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"
import { PageActions } from "./PageActions"

/** What there is to do with an event type in the list. */
export function EventTypeActions({ eventType }: { eventType: EventType }) {
  const { id, title, isPublic, isArchived, data } = eventType
  const { site } = useViewer().organization
  const { viewer, update, isPending, writeError } = useEventType(id)
  useRefusal(writeError)

  async function archive() {
    const confirmed = await modals.confirm({
      title: `Archive ${title}?`,
      description: "Nobody can book it any more. What’s booked already stays.",
      confirmLabel: "Archive",
      cancelLabel: "Keep it"
    })
    if (confirmed && (await update({ isArchived: true }))) {
      announce(`${title} is archived`)
    }
  }

  async function restore() {
    if (await update({ isArchived: false })) {
      announce(`${title} is back`)
    }
  }

  if (isArchived) {
    return (
      viewer.canManage && (
        <Button variant="outline" size="sm" aria-disabled={isPending()} onClick={() => void restore()}>
          Restore
        </Button>
      )
    )
  }
  return (
    <PageActions
      title={title}
      address={`${site}/${data.slug}`}
      isPublic={isPublic}
      canManage={viewer.canManage}
      isPending={isPending()}
      onTurn={async (next) => (await update({ isPublic: next })) !== null}
      edit={<Link to="/event-types/$id" params={{ id }} />}
      endLabel="Archive"
      onEnd={() => void archive()}
    />
  )
}
