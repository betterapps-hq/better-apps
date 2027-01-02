import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useState } from "react"
import { AddressField } from "../components/AddressField"
import { Sheet } from "../dialogs/Sheet"
import { checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { toSlug, whyNotEnding } from "../forms/slug"
import { shownAddress } from "../lib/addresses"
import { useAction } from "../lib/useAction"
import { shortLinksRepository } from "../repositories"
import { formType } from "../server/recordTypes"
import { checkFreeEnding } from "./share.functions"

interface NewLinkDialogProps {
  formId: string
  /** Where short links open. */
  linksOrigin: string
  onMade: (linkId: string) => void
  onClose: () => void
}

const toEnding = (typed: string) => typed.trim().toLowerCase()

/** Makes a short link for one place. Its ending comes from the place's name until someone types their own. */
export function NewLinkDialog({ formId, linksOrigin, onMade, onClose }: NewLinkDialogProps) {
  const { mutateAsync: create } = shortLinksRepository.useCreateLink(formId)
  const { writeError, run } = useAction()
  const [isOwnEnding, setOwnEnding] = useState(false)
  const form = useAppForm({
    defaultValues: { name: "", ending: "" },
    onSubmit: async ({ value: { name, ending } }) => {
      await run(async () => {
        const {
          link: { id }
        } = await create({
          target: { subjectType: formType, subjectId: formId },
          owner: "org",
          code: toEnding(ending),
          metadata: { name: name.trim() }
        })
        onMade(id)
        onClose()
      }, "Your link is ready")
    }
  })

  return (
    <Sheet title="New short link" onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="name"
              label="Where will you share it?"
              hint="Only your team sees this name."
              placeholder="Library poster"
              maxLength={60}
              validators={{ onSubmit: checkGiven("Say where you’ll share it, such as a newsletter.") }}
              listeners={{
                onChange: ({ value }) => {
                  if (!isOwnEnding) {
                    form.setFieldValue("ending", toSlug(value))
                  }
                }
              }}
            />
            <form.Field
              name="ending"
              validators={{
                onChangeAsyncDebounceMs: 300,
                onChangeAsync: async ({ value }) => {
                  const code = toEnding(value)
                  if (whyNotEnding(code)) {
                    return undefined
                  }
                  return (await checkFreeEnding({ data: { code } })) ? undefined : "Someone has that one. Try another."
                },
                onSubmit: ({ value }) => whyNotEnding(toEnding(value))
              }}
            >
              {(field) => {
                const { value, meta } = field.state
                const [error] = meta.errors
                const isFree = meta.isDirty && !meta.isValidating && !error && !whyNotEnding(toEnding(value))
                return (
                  <AddressField
                    label="Ending"
                    before={`${shownAddress(linksOrigin)}/s/`}
                    maxLength={60}
                    value={value}
                    isFree={isFree}
                    error={error}
                    hint={isFree ? <span className="is-free">Nobody else has this one.</span> : undefined}
                    onBlur={field.handleBlur}
                    onChange={(ending) => {
                      setOwnEnding(true)
                      field.handleChange(ending)
                    }}
                  />
                )
              }}
            </form.Field>
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Making it">Make the link</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </Sheet>
  )
}
