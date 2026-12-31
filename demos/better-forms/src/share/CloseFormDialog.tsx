import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { TextareaField } from "@buildkitgg/shadcn-tanstack-form"
import { useRouter } from "@tanstack/react-router"
import { Sheet } from "../dialogs/Sheet"
import { checkGiven } from "../fields/checks"
import { useAppForm } from "../fields/useAppForm"
import { changeClosedWords, stopAnswers } from "../forms/forms.functions"
import { useAction } from "../lib/useAction"

interface CloseFormDialogProps {
  form: { id: string; name: string; answers: number }
  /** What a form that's closed already says, to change only that. */
  closedWords?: string
  onClose: () => void
}

const usualWords = "Thank you for all your answers. We aren’t taking any more."

/** Stops a form from taking answers, or changes what it says while it's closed. */
export function CloseFormDialog({ form: { id, name, answers }, closedWords, onClose }: CloseFormDialogProps) {
  const router = useRouter()
  const { writeError, run } = useAction()
  const isClosed = closedWords !== undefined
  const form = useAppForm({
    defaultValues: { words: closedWords ?? usualWords },
    onSubmit: async ({ value }) => {
      const change = { data: { formId: id, words: value.words.trim() } }
      const isDone = isClosed
        ? await run(() => changeClosedWords(change), "Saved")
        : await run(() => stopAnswers(change), "The form is closed")
      if (isDone) {
        onClose()
        await router.invalidate({ sync: true })
      }
    }
  })

  return (
    <Sheet
      title={isClosed ? "What people see" : `Close “${name}”`}
      about={
        isClosed
          ? "This is on the form for as long as it’s closed."
          : `Nobody can send or change an answer while it’s closed. ${answers > 0 ? `You keep the ${answers} you have, and you` : "You"} can open it again whenever you like.`
      }
      onClose={onClose}
    >
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <TextareaField
              form={form}
              name="words"
              label={isClosed ? "The words on the closed form" : "What people see"}
              maxLength={300}
              rows={2}
              validators={{ onSubmit: checkGiven("Say something, so people know what’s going on.") }}
            />
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                {isClosed ? "Cancel" : "Keep it open"}
              </Button>
              <form.Submit busy={isClosed ? "Saving" : "Closing it"}>
                {isClosed ? "Save" : "Close the form"}
              </form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </Sheet>
  )
}
