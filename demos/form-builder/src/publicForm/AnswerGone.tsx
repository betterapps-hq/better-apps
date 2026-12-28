import { UnlinkIcon } from "lucide-react"
import type { PublicForm } from "../server/publicForm.server"
import { BrandedPage } from "./BrandedPage"
import { WriteButton } from "./WriteButton"

/** What shows at an answer's address without its private link, or once the answer is deleted. */
export function AnswerGone({ form: { brand, content } }: { form: PublicForm }) {
  return (
    <BrandedPage brand={brand}>
      <section className="ticket paper">
        <p className="pad-top">
          <strong>{content.name}</strong>
        </p>
        <div className="note-card">
          <span className="tile is-pen">
            <UnlinkIcon />
          </span>
          <h1>This answer doesn’t open here</h1>
          <p>Only its own link opens it. If you used that link, {brand.name} may have deleted the answer.</p>
          <WriteButton brand={brand} />
        </div>
      </section>
    </BrandedPage>
  )
}
