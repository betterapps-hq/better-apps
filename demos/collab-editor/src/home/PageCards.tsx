import type { PageSummary } from "../pages/page"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { PageCard } from "./PageCard"

interface PageCardsProps {
  pages: readonly PageSummary[]
}

export function PageCards({ pages }: PageCardsProps) {
  const { others } = useSpaceRoom()
  return (
    <ul className="page-cards">
      {pages.map((page) => (
        <li key={page.id}>
          <PageCard page={page} readers={others.filter(({ metadata }) => metadata?.pageId === page.id)} />
        </li>
      ))}
    </ul>
  )
}
