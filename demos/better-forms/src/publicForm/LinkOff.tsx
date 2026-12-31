import { UnlinkIcon } from "lucide-react"
import { BrandMark } from "../components/BrandMark"
import type { FormBrand } from "../server/publicForm.server"
import { BrandedPage } from "./BrandedPage"
import { WriteButton } from "./WriteButton"

interface LinkOffProps {
  /** Whose link it was and the form it opened, unless it never was one. */
  owner: { brand: FormBrand; formName: string } | null
}

/** What shows for a short link that doesn't open. */
export function LinkOff({ owner }: LinkOffProps) {
  if (!owner) {
    return (
      <main id="main" className="message-page link-off">
        <section className="card note-card">
          <span className="tile is-pen">
            <UnlinkIcon />
          </span>
          <h1>This link doesn’t open anything</h1>
          <p>It may have a letter wrong. If you’d still like to answer, ask whoever gave it to you for a new one.</p>
        </section>
        <p className="row muted small">
          <BrandMark />
          Made with Better Forms
        </p>
      </main>
    )
  }
  const { brand, formName } = owner
  return (
    <BrandedPage brand={brand}>
      <section className="ticket paper">
        <p className="pad-top">
          <strong>{formName}</strong>
        </p>
        <div className="note-card">
          <span className="tile is-pen">
            <UnlinkIcon />
          </span>
          <h1>This link is off</h1>
          <p>{brand.name} turned it off. If you’d still like to answer, ask them for a new link.</p>
          <WriteButton brand={brand} />
        </div>
      </section>
    </BrandedPage>
  )
}
