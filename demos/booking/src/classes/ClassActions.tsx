import { Link } from "@tanstack/react-router"
import { PageActions } from "../eventTypes/PageActions"
import { announce } from "../lib/announce"
import type { SeriesEntry, useSeriesList } from "../lib/scheduling"
import { useViewer } from "../session/useViewer"
import { modals } from "../ui"

interface ClassActionsProps {
  series: SeriesEntry
  list: ReturnType<typeof useSeriesList>
}

/** What there is to do with a class in the list. */
export function ClassActions({ series, list }: ClassActionsProps) {
  const { id, title, isPublic, metadata, viewer } = series
  const { site } = useViewer().organization

  async function cancel() {
    const confirmed = await modals.confirm({
      title: `Cancel ${title}?`,
      description: "This cancels every date that’s left. We’ll email everyone who has signed up.",
      confirmLabel: "Cancel class",
      cancelLabel: "Keep it"
    })
    if (confirmed && (await list.cancel(series))) {
      announce(`${title} is cancelled`)
    }
  }

  return (
    <PageActions
      title={title}
      address={`${site}/${metadata?.slug}`}
      isPublic={isPublic}
      canManage={viewer.canManage}
      isPending={list.isPending(id)}
      onTurn={async (next) => (await list.update(series, { isPublic: next })) !== null}
      edit={<Link to="/classes/$id/edit" params={{ id }} />}
      endLabel="Cancel class"
      onEnd={() => void cancel()}
    />
  )
}
