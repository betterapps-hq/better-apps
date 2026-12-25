import { Button } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { PenLineIcon } from "lucide-react"
import { When } from "../components/When"
import { whenIn } from "../lib/when"
import { LivePage } from "../page/LivePage"
import type { PageSummary } from "../pages/page"
import { Faces } from "../people/Faces"
import { sayWhat } from "../people/listNames"
import { firstNameOf, type Someone } from "../people/person"
import { useSpace } from "../spaces/useSpace"

interface LiveCardProps {
  page: PageSummary
  writers: readonly Someone[]
}

/** The page people are writing right now, as they write it, or the one that changed last. */
export function LiveCard({ page, writers }: LiveCardProps) {
  const { people } = useSpace()
  const isLive = writers.length > 0
  const changedBy = people.find(({ id }) => id === page.changedBy)
  const changers = changedBy ? [{ userId: changedBy.id, name: changedBy.name }] : []
  const shown = isLive ? writers : changers
  return (
    <section className="card live-card" aria-label={isLive ? "Being written now" : "Changed last"}>
      <header>
        {shown.length > 0 && <Faces people={shown} size="sm" label={isLive ? "Writing" : "Changed it last"} />}
        <p>
          {isLive ? (
            <>
              <span className="on-desktop">{sayWhat(writers, "writing")}</span>
              <span className="on-phone">Writing now</span>
            </>
          ) : (
            <>
              {changedBy ? `${firstNameOf(changedBy)} changed this ` : "Changed "}
              <When at={page.changedAt} say={whenIn} />
            </>
          )}
        </p>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link to="/pages/$pageId" params={{ pageId: page.id }} />}
        >
          {isLive ? (
            <>
              <PenLineIcon className="on-desktop" />
              <span className="on-desktop">Join them</span>
              <span className="on-phone">Join</span>
            </>
          ) : (
            "Open"
          )}
        </Button>
      </header>
      <LivePage page={page} writers={writers} />
    </section>
  )
}
