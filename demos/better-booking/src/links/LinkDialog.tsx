import type { ShortLink } from "@better-apps/short-links/react"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@buildkitgg/shadcn"
import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { useAction } from "../lib/useAction"
import { shownAddress } from "../lib/words"
import { shortLinksRepository } from "../repositories"
import { sharedOnOf } from "./linkNotes"
import type { LinkTarget } from "./useLinkTargets"

interface LinkDialogProps {
  /** The link to change, or `null` to make one. */
  link: ShortLink | null
  targets: readonly LinkTarget[]
  /** Where the organization's links open. */
  origin: string
  onClose: () => void
}

/** Makes a short link, or changes the note of where one is shared. */
export function LinkDialog({ link, targets, origin, onClose }: LinkDialogProps) {
  const { mutateAsync: update } = shortLinksRepository.useUpdateLink(link?.id)
  const { mutateAsync: create } = shortLinksRepository.useCreateLink()
  const { writeError, run } = useAction()

  function save({ targetId, sharedOn, code }: { targetId: string; sharedOn: string; code: string }) {
    const metadata = { sharedOn }
    if (link) {
      return update({ linkId: link.id, metadata })
    }
    const { subjectType, subjectId } = targets.find((target) => target.subjectId === targetId)!
    return create({ target: { subjectType, subjectId }, owner: "org", metadata, code: code || undefined })
  }

  const form = useAppForm({
    defaultValues: {
      targetId: targets[0]?.subjectId ?? "",
      sharedOn: sharedOnOf(link?.metadata ?? null),
      code: ""
    },
    onSubmit: async ({ value }) => {
      if (await run(() => save(value), link ? "Changes saved" : "Your link is ready")) {
        onClose()
      }
    }
  })

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{link ? "Change link" : "New link"}</DialogTitle>
          <DialogDescription>
            {link
              ? "Its address and the page it opens stay the same."
              : "Make one for each place you share, to see which brings people in."}
          </DialogDescription>
        </DialogHeader>
        <form.AppForm>
          <form.Form className="stack gap-6">
            {!link && (
              <form.AppField name="targetId">
                {({ Choice }) => (
                  <Choice
                    label="Goes to"
                    items={targets.map(({ subjectId, title }) => ({ value: subjectId, label: title }))}
                  />
                )}
              </form.AppField>
            )}
            <InputField
              form={form}
              name="sharedOn"
              label="Shared on"
              placeholder="Library poster"
              required
              validators={{ onSubmit: checkGiven("Enter where you’ll share it.") }}
              maxLength={60}
            />
            {!link && (
              <form.AppField name="code">
                {({ Address }) => (
                  <Address
                    label="Address"
                    before={`${shownAddress(origin)}/s/`}
                    placeholder="guitar"
                    hint="Leave it empty and we’ll make one up."
                  />
                )}
              </form.AppField>
            )}
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit>{link ? "Save changes" : "Create link"}</form.Submit>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}
