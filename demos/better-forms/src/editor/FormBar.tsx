import { Link, useMatch, useMatchRoute } from "@tanstack/react-router"
import { ChevronLeftIcon, DownloadIcon, ExternalLinkIcon } from "lucide-react"
import { useState } from "react"
import { BrandMark } from "../components/BrandMark"
import { StatusPill } from "../components/StatusPill"
import { FormMenu } from "../forms/FormMenu"
import { TopBar } from "../shell/TopBar"
import { FormTabs } from "./FormTabs"
import { PreviewDialog } from "./PreviewDialog"
import { PublishButton } from "./PublishButton"
import { SaveNote } from "./SaveNote"
import { useFormDraft } from "./useFormDraft"

/** The bar over a form's tabs, with its name and what isn't published yet. */
export function FormBar() {
  const { form, draft, changes } = useFormDraft()
  const isEditing = Boolean(useMatchRoute()({ to: "/forms/$formId/questions" }))
  const reading = useMatch({ from: "/_app/forms/$formId/answers", shouldThrow: false })
  const isReading = reading !== undefined && form.answers > 0
  const [isPreviewing, setPreviewing] = useState(false)
  const { address, status } = form
  return (
    <TopBar
      isBusy
      start={
        <>
          <BrandMark />
          <Link to="/" className="top-back" aria-label="All forms">
            <ChevronLeftIcon className="icon" />
          </Link>
          <strong className="top-name one-line">{draft.name || "Untitled form"}</strong>
          <StatusPill status={status} />
        </>
      }
      tabs={<FormTabs />}
      end={
        <>
          {isEditing && <SaveNote />}
          {isReading && (
            <a className="see-form is-long" href={`/forms/${form.id}/answers.csv`} download>
              <DownloadIcon className="icon" />
              <span className="see-form-words">
                {reading.search.search ? `Download all ${form.answers}` : "Download spreadsheet"}
              </span>
            </a>
          )}
          {address && !isReading && (!isEditing || changes.length === 0) && (
            <a className="see-form" href={address} target="_blank" rel="noreferrer">
              <ExternalLinkIcon className="icon" />
              <span className="see-form-words">See the form</span>
            </a>
          )}
          <PublishButton />
          <span className="top-more">
            <FormMenu
              form={{ ...form, name: draft.name }}
              {...(isEditing ? { onPreview: () => setPreviewing(true) } : {})}
            />
          </span>
          {isPreviewing && <PreviewDialog onClose={() => setPreviewing(false)} />}
        </>
      }
    />
  )
}
