import { Textarea } from "@buildkitgg/shadcn"
import { useEffect, useRef, useState } from "react"
import { CoverButton } from "./CoverButton"
import { useFormDraft } from "./useFormDraft"

/** The top of the form: its cover, its name and what it's for. */
export function FormHead() {
  const { draft, form, missing, change } = useFormDraft()
  const { name, description } = draft
  const nameBox = useRef<HTMLTextAreaElement>(null)
  const isMissing = missing?.where === "name"
  // A new form starts with its name. Someone who empties the name later is in the box already.
  const [isNew] = useState(!form.published && !name)

  useEffect(() => {
    if (isNew) {
      nameBox.current?.focus({ preventScroll: true })
    }
  }, [isNew])

  useEffect(() => {
    if (isMissing) {
      nameBox.current?.focus()
    }
  }, [isMissing])

  return (
    <div className="form-head">
      <CoverButton />
      <div className="form-head-words">
        <Textarea
          ref={nameBox}
          className="form-name"
          aria-label="The form’s name"
          aria-invalid={isMissing || undefined}
          aria-describedby={isMissing ? "name-missing" : undefined}
          placeholder="Give your form a name"
          rows={1}
          maxLength={100}
          value={name}
          onChange={({ target }) => change((before) => ({ ...before, name: target.value.replaceAll("\n", " ") }))}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
            }
          }}
        />
        {isMissing && (
          <p id="name-missing" className="with-warning">
            {missing.words}
          </p>
        )}
        <Textarea
          className="form-description"
          aria-label="What it’s for"
          placeholder="Say what it’s for, if it helps"
          rows={1}
          maxLength={500}
          value={description}
          onChange={({ target }) => change((before) => ({ ...before, description: target.value }))}
        />
      </div>
    </div>
  )
}
