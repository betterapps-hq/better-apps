import { useWindowEvent } from "@mantine/hooks"
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { describeChanges } from "../forms/describeChanges"
import { keepDraft } from "../forms/forms.functions"
import type { Missing } from "../forms/whyNotPublish"
import { useRefusal } from "../lib/useRefusal"
import type { FormDetails } from "../server/forms.server"
import { DraftKeeper } from "./DraftKeeper"
import { FormDraftContext } from "./formDraftContext"

interface FormDraftProviderProps {
  form: FormDetails
  children: ReactNode
}

/** Shares a form and what the team is changing about it with its header and every one of its tabs. */
export function FormDraftProvider({ form, children }: FormDraftProviderProps) {
  const [keeper] = useState(
    () => new DraftKeeper(form, (draft, basedOn) => keepDraft({ data: { formId: form.id, draft, basedOn } }))
  )
  const { draft, status, error } = useSyncExternalStore(keeper.subscribe, keeper.getState, keeper.getState)
  const [missing, setMissing] = useState<Missing | null>(null)
  const [addedCovers, setAddedCovers] = useState<Record<string, string>>({})
  useRefusal(error)

  useEffect(() => keeper.take(form), [keeper, form])
  // Whoever leaves right after typing keeps what they typed.
  useEffect(() => () => void keeper.save(), [keeper])
  useWindowEvent("pagehide", () => void keeper.save())
  useWindowEvent("online", () => void keeper.save())

  const { coverFileId } = draft
  return (
    <FormDraftContext
      value={{
        form,
        draft,
        changes: form.published ? describeChanges(form.published, draft) : [],
        status,
        coverUrl: coverFileId ? (form.covers[coverFileId] ?? addedCovers[coverFileId] ?? null) : null,
        change: (update) => {
          setMissing(null)
          keeper.change(update)
        },
        save: keeper.save,
        addCover: (fileId, url) => {
          setAddedCovers((covers) => ({ ...covers, [fileId]: url }))
          keeper.change((before) => ({ ...before, coverFileId: fileId }))
        },
        missing,
        setMissing
      }}
    >
      {children}
    </FormDraftContext>
  )
}
