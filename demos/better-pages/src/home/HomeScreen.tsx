import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { InviteButton } from "../invite/InviteButton"
import { useCreatePage } from "../pages/useCreatePage"
import { Faces } from "../people/Faces"
import { isWriting } from "../people/person"
import { canWrite } from "../spaces/roles"
import { useHere } from "../spaces/useHere"
import { useSpace } from "../spaces/useSpace"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { LiveCard } from "./LiveCard"
import { MentionsCard } from "./MentionsCard"
import { PageCards } from "./PageCards"

/** The space: what's being written right now, where the viewer was mentioned, and every other page. */
export function HomeScreen() {
  const { name, pages, viewer } = useSpace()
  const { others } = useSpaceRoom()
  const here = useHere()
  const { isBusy, create } = useCreatePage()
  const mayWrite = canWrite({ roles: [viewer.role] })
  const writersOf = (pageId: string) => others.filter((each) => each.metadata?.pageId === pageId && isWriting(each))
  // Sorting keeps the order of pages with as many writers, which is the latest change first.
  const [live, ...more] = pages.toSorted((one, other) => writersOf(other.id).length - writersOf(one.id).length)

  return (
    <div className="screen">
      <header className="screen-header">
        <h1 className="title">{name}</h1>
        <div className="screen-people">
          <span className="here-count">{here.length} here now</span>
          <Faces people={here} viewerId={viewer.id} label="Here now" />
        </div>
        {mayWrite && <InviteButton />}
      </header>
      {live ? (
        <>
          <div className="home-top">
            {/* Each page has its own connection, so another page is a new card. */}
            <LiveCard key={live.id} page={live} writers={writersOf(live.id)} />
            <MentionsCard />
          </div>
          <section className="home-more" aria-labelledby="more-pages">
            <div className="section-header">
              <h2 id="more-pages">More pages</h2>
              {mayWrite && (
                <Button variant="outline" aria-disabled={isBusy} onClick={() => void create()}>
                  <PlusIcon />
                  New page
                </Button>
              )}
            </div>
            {more.length > 0 ? (
              <PageCards pages={more} />
            ) : (
              <p className="quiet">This is the space’s only page so far.</p>
            )}
          </section>
        </>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No pages yet</EmptyTitle>
            <EmptyDescription>
              {mayWrite
                ? "Start one, then invite people to write it with you."
                : "They show up here as soon as someone starts one."}
            </EmptyDescription>
          </EmptyHeader>
          {mayWrite && (
            <EmptyContent>
              <Button size="lg" aria-disabled={isBusy} onClick={() => void create()}>
                <PlusIcon />
                New page
              </Button>
            </EmptyContent>
          )}
        </Empty>
      )}
    </div>
  )
}
