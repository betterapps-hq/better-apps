import { sampleAnswers } from "../editor/sampleAnswers"
import { readyQuestions } from "../forms/formContent"
import { shownAddress } from "../lib/addresses"
import { useExample } from "../organization/useExample"
import { ThanksPreview } from "../publicForm/ThanksPreview"
import type { FormBrand } from "../server/publicForm.server"
import { Poster } from "../share/Poster"
import { posterWords } from "../share/posterWords"

/** The page after someone's answer, and the poster, small and in the brand. */
export function BrandExamples({ brand, site }: { brand: FormBrand; site: string }) {
  const {
    form: { content: published, coverUrl, slug }
  } = useExample()
  const content = { ...published, color: null }
  const url = `${site}/${slug}`
  return (
    <div className="brand-examples" inert>
      <div className="small-screen">
        <div className="small-page">
          <ThanksPreview
            content={content}
            coverUrl={coverUrl}
            brand={brand}
            number={12}
            answers={sampleAnswers(readyQuestions(content))}
          />
        </div>
      </div>
      <Poster
        words={posterWords(undefined, content)}
        color={brand.color}
        coverUrl={coverUrl}
        brand={brand}
        link={{ url, address: shownAddress(url) }}
      />
    </div>
  )
}
