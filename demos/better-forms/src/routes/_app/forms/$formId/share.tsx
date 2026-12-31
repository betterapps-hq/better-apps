import { buttonVariants } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { z } from "zod"
import { useFormDraft } from "../../../../editor/useFormDraft"
import { useFreshData } from "../../../../lib/useFreshData"
import { getSharing } from "../../../../share/share.functions"
import { SharePage } from "../../../../share/SharePage"

export const Route = createFileRoute("/_app/forms/$formId/share")({
  validateSearch: z.object({
    /** Whether it was published just now. */
    isNew: z.boolean().optional().catch(undefined)
  }),
  loader: ({ params }) => getSharing({ data: { formId: params.formId } }),
  component: Share
})

function Share() {
  const { formId } = Route.useParams()
  const { isNew = false } = Route.useSearch()
  const { pulse, linksOrigin, ...answers } = Route.useLoaderData()
  const { published, address, slug } = useFormDraft().form
  useFreshData(pulse, formId)

  if (!published || !address || !slug) {
    return (
      <main id="main" className="sides is-one">
        <div className="side-work">
          <div className="nothing">
            <h1 className="page-title">Nothing to share yet</h1>
            <p>Publish the form, and it gets an address, a short link and a poster with a QR code.</p>
            <Link to="/forms/$formId/questions" params={{ formId }} className={buttonVariants()}>
              Back to the questions
            </Link>
          </div>
        </div>
      </main>
    )
  }
  return (
    <SharePage
      content={published}
      url={address}
      slug={slug}
      linksOrigin={linksOrigin}
      answers={answers}
      isNew={isNew}
    />
  )
}
