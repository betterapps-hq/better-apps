import { createContext } from "react"
import type { FormChange } from "../forms/describeChanges"
import type { FormContent } from "../forms/formContent"
import type { Missing } from "../forms/whyNotPublish"
import type { FormDetails } from "../server/forms.server"
import type { DraftState } from "./DraftKeeper"

export interface FormDraft {
  form: FormDetails
  draft: FormContent
  /** Everything people don't see yet. Empty until it's published for the first time. */
  changes: FormChange[]
  status: DraftState["status"]
  coverUrl: string | null
  change: (update: (draft: FormContent) => FormContent) => void
  /** Saves right away, and gives back whether everything is. */
  save: () => Promise<boolean>
  addCover: (fileId: string, url: string) => void
  /** What it needs before it can be published, once someone tried. */
  missing: Missing | null
  setMissing: (missing: Missing | null) => void
}

export const FormDraftContext = createContext<FormDraft | null>(null)
