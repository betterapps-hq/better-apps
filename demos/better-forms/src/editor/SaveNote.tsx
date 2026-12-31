import { useFormDraft } from "./useFormDraft"

/** Whether what someone just typed is saved. */
export function SaveNote() {
  const { form, status, save } = useFormDraft()
  if (status === "failed") {
    return (
      <output className="top-note is-bad">
        Not saved.{" "}
        <button type="button" className="text-link" onClick={() => void save()}>
          Try again
        </button>
      </output>
    )
  }
  const saved = form.published ? "Saved" : "Only your team sees it"
  return <output className="top-note">{status === "saving" ? "Saving" : saved}</output>
}
