import { FileQuestionMarkIcon } from "lucide-react"
import { NotFound } from "../components/NotFound"
import type { FormBrand } from "../server/publicForm.server"
import { BrandedPage } from "./BrandedPage"
import { WriteButton } from "./WriteButton"

/** What shows for an address without a form at it. `brand` is whose address it is, when it's anyone's. */
export function NoForm({ brand }: { brand: FormBrand | null }) {
  if (!brand) {
    return <NotFound />
  }
  return (
    <BrandedPage brand={brand}>
      <section className="ticket paper note-card">
        <span className="tile is-pen">
          <FileQuestionMarkIcon />
        </span>
        <h1>There’s no form here</h1>
        <p>Check the address for a letter that’s wrong, or ask {brand.name} for a new link.</p>
        <WriteButton brand={brand} />
      </section>
    </BrandedPage>
  )
}
