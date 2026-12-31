import { Button } from "@buildkitgg/shadcn"
import { PlusIcon } from "lucide-react"
import { useEffect } from "react"
import { useIsNarrow } from "../lib/useIsNarrow"
import { linkRowId, type LinkActions } from "./linkActions"
import { LinkList } from "./LinkList"
import { LinkTable } from "./LinkTable"
import type { useFormLinks } from "./useFormLinks"

interface ShortLinksProps extends LinkActions {
  found: ReturnType<typeof useFormLinks>
  answers: { byLink: Readonly<Record<string, number>>; direct: number }
  shownId: string | undefined
  madeId: string | null
  onNew: () => void
  /** Opens a link's own sheet, on a phone. */
  onOpen: (linkId: string) => void
}

/** The form's short links, with the button that makes one. */
export function ShortLinks({ found, answers, shownId, madeId, onNew, onOpen, ...actions }: ShortLinksProps) {
  const isNarrow = useIsNarrow()
  const { links, isLoaded, error, reload } = found

  // A new one is the last of the list, which can be out of sight.
  useEffect(() => {
    if (madeId) {
      document.getElementById(linkRowId(madeId))?.scrollIntoView({ block: "center" })
    }
  }, [madeId])

  return (
    <section className="short-links" aria-labelledby="short-links">
      <div className="short-links-heading">
        <div className="grow">
          <h2 id="short-links" className="section-title">
            Short links
          </h2>
          <p className="muted">Make one for each place you share the form, and see which brings answers.</p>
        </div>
        <Button variant="outline" className="button-line" onClick={onNew}>
          <PlusIcon />
          New link
        </Button>
      </div>
      {error && links.length === 0 && (
        <p className="card links-missing">
          <span className="grow">Your short links didn’t load.</span>
          <Button variant="outline" className="button-line" onClick={() => void reload().catch(() => undefined)}>
            Try again
          </Button>
        </p>
      )}
      {isLoaded &&
        (isNarrow ? (
          <LinkList links={links} answers={answers} onOpen={({ id }) => onOpen(id)} />
        ) : (
          <LinkTable links={links} answers={answers} shownId={shownId} madeId={madeId} {...actions} />
        ))}
    </section>
  )
}
