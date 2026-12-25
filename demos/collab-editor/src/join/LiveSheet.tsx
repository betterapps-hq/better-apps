import { usePresence } from "@better-apps/presence/react"
import type { PageRoomTypes } from "../appTypes"
import { LivePage } from "../page/LivePage"
import type { PageSummary } from "../pages/page"
import { Faces } from "../people/Faces"
import { sayWhat } from "../people/listNames"
import { isMember, isWriting } from "../people/person"
import type { SpaceSummary } from "../spaces/members.server"
import { pageSubject } from "../subjects"

interface LiveSheetProps {
  space: SpaceSummary
  page: PageSummary
}

/** A page of the space as it's being written, before the visitor is in it. Nobody there sees them watch. */
export function LiveSheet({ space, page }: LiveSheetProps) {
  // The page's room lets in whoever has the link. The space's is for the people in it.
  const { others } = usePresence<PageRoomTypes>(pageSubject(page.id))
  const here = others.filter(isMember)
  const writers = here.filter(isWriting)
  const reading = here.length > 0 ? sayWhat(here, "reading") : space.name
  return (
    <>
      <div className="sheet-people">
        {here.length > 0 && <Faces people={here} label="Has it open" />}
        <p>{writers.length > 0 ? sayWhat(writers, "writing") : reading}</p>
      </div>
      <LivePage page={page} writers={writers} />
    </>
  )
}
