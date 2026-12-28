import type { ReactNode } from "react"
import { BrowserFrame } from "../components/BrowserFrame"
import { readyQuestions } from "../forms/formContent"
import { FormPreview } from "../publicForm/FormPreview"
import type { FormBrand } from "../server/publicForm.server"
import { useExample } from "./useExample"

interface ExampleStageProps {
  /** Such as "What people see". */
  title: string
  /** Where the form is, such as `https://forms.harbor-repair.example.com`. */
  site: string
  /** Whether the site doesn't work yet. */
  isWaiting?: boolean
  brand: FormBrand
  /** Whether the form shows in the brand's color, also when it has its own. */
  isInBrand?: boolean
  className?: string
  /** What stands under the browser. */
  children?: ReactNode
}

/** One of the organization's forms in a browser, next to what changes how it looks or where it is. */
export function ExampleStage({
  title,
  site,
  isWaiting = false,
  brand,
  isInBrand = false,
  className = "",
  children
}: ExampleStageProps) {
  const {
    form: { content, coverUrl, slug }
  } = useExample()
  // Next to the other examples there's room for one question and the button.
  const questions = children ? readyQuestions(content).slice(0, 1) : readyQuestions(content)
  return (
    <aside className="side-stage is-only-wide" aria-labelledby="example">
      <div className={`stage-in example ${className}`}>
        <h2 id="example" className="stage-heading">
          {title}
        </h2>
        <BrowserFrame address={`${site}/${slug}`} isWaiting={isWaiting} isNarrow>
          <div className="preview-page" inert>
            <FormPreview
              content={isInBrand ? { ...content, color: null } : content}
              coverUrl={coverUrl}
              brand={brand}
              questions={questions}
            />
          </div>
        </BrowserFrame>
        {children}
      </div>
    </aside>
  )
}
