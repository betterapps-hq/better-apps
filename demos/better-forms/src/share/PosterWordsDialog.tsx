import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { InputField, TextareaField } from "@buildkitgg/shadcn-tanstack-form"
import { Sheet } from "../dialogs/Sheet"
import { checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { useAction } from "../lib/useAction"
import { shortLinksRepository } from "../repositories"
import type { PosterWords } from "./posterWords"
import type { FormLink } from "./useFormLinks"

interface PosterWordsDialogProps {
  link: FormLink
  /** What the poster says now. */
  words: PosterWords
  onClose: () => void
}

/** Gives one link's poster its own words. */
export function PosterWordsDialog({ link: { id, notes }, words, onClose }: PosterWordsDialogProps) {
  const { mutateAsync: update } = shortLinksRepository.useUpdateLink(id)
  const { isPending, writeError, run } = useAction()
  const { name, poster } = notes

  async function save(next: PosterWords | undefined, done: string) {
    const metadata = next ? { name, poster: next } : { name }
    if (await run(() => update({ linkId: id, metadata }), done)) {
      onClose()
    }
  }

  const form = useAppForm({
    defaultValues: words,
    onSubmit: ({ value }) => save(value, "The poster has its own words")
  })

  return (
    <Sheet title="The poster’s own words" about="Only this poster changes. The form keeps its words." onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <InputField
              form={form}
              name="title"
              label="Title"
              maxLength={100}
              validators={{ onSubmit: checkGiven("Give the poster a title.") }}
            />
            <TextareaField form={form} name="under" label="Under the title" maxLength={300} rows={2} />
            <InputField form={form} name="beside" label="Beside the QR code" maxLength={60} />
            <form.Refusal error={writeError} />
            <DialogFooter className="has-start">
              {poster && (
                <Button
                  variant="ghost"
                  className="button-quiet footer-start"
                  aria-disabled={isPending}
                  onClick={() => void save(undefined, "The poster has the form’s words again")}
                >
                  Use the form’s words
                </Button>
              )}
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Saving">Save</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </Sheet>
  )
}
