import { Link } from "@tanstack/react-router"
import { PencilIcon } from "lucide-react"
import { When } from "../components/When"
import { whenIn } from "../lib/when"
import { titleOf, type PageSummary } from "../pages/page"
import { Faces } from "../people/Faces"
import { styleOf } from "../people/inks"
import { sayWhatBriefly } from "../people/listNames"
import { isWriting, type Someone } from "../people/person"
import { useInkOf } from "../people/useInkOf"
import { useSpace } from "../spaces/useSpace"

interface PageCardProps {
  page: PageSummary
  /** Everyone else who has it open. */
  readers: readonly Someone[]
}

/** A page as a sheet with its first words, and who's in it or when it last changed. */
export function PageCard({ page, readers }: PageCardProps) {
  const { people } = useSpace()
  const inkOf = useInkOf()
  const writers = readers.filter(isWriting)
  const changedBy = people.filter(({ id }) => id === page.changedBy).map(({ id, name }) => ({ userId: id, name }))
  const isOpen = readers.length > 0
  const reading = isOpen ? sayWhatBriefly(readers, "reading") : null
  const doing = writers.length > 0 ? sayWhatBriefly(writers, "writing") : reading
  return (
    <Link to="/pages/$pageId" params={{ pageId: page.id }} className="page-card">
      <div className="card page-card-sheet">
        <h3>{titleOf(page)}</h3>
        <p>{page.words || "Nothing written yet."}</p>
      </div>
      <div className="page-card-foot" style={writers[0] && styleOf(inkOf(writers[0].userId))}>
        {writers.length > 0 && <PencilIcon />}
        <span data-live={writers.length > 0 || undefined}>
          {doing ?? (
            <>
              Changed <When at={page.changedAt} say={whenIn} />
            </>
          )}
        </span>
        <Faces
          people={isOpen ? readers : changedBy}
          size="xs"
          most={3}
          label={isOpen ? "Has it open" : "Changed it last"}
        />
      </div>
    </Link>
  )
}
