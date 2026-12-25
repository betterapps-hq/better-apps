import type { ShortLink } from "@better-apps/short-links/react"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText
} from "@buildkitgg/shadcn"
import { useId, useState, type FormEvent } from "react"
import { ChoiceField } from "../components/ChoiceField"
import { TextField } from "../components/TextField"
import { attempt } from "../lib/attempt"
import { useAction } from "../lib/useAction"
import { shownAddress } from "../lib/words"
import { subjectTypes } from "../scheduling/feature"
import type { getLinkTargets } from "../scheduling/host.functions"
import { linkCodePattern, sharedOnOf } from "./linkCode"
import type { StudioLinks } from "./useStudioLinks"

interface LinkDialogProps {
  /** The link to change, or `null` to make one. */
  link: ShortLink | null
  client: StudioLinks["client"]
  targets: Awaited<ReturnType<typeof getLinkTargets>>["targets"]
  /** Where the organization's links open. */
  address: string
  onClose: () => void
}

/** Makes a short link, or changes the note of where one is shared. */
export function LinkDialog({ link, client, targets, address, onClose }: LinkDialogProps) {
  const id = useId()
  const { isBusy, run } = useAction()
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "")
  const [sharedOn, setSharedOn] = useState(sharedOnOf(link?.metadata ?? null))
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const metadata = { sharedOn }
    if (link) {
      return client.update({ id: link.id, metadata })
    }
    const isClass = targets.find((target) => target.id === targetId)?.kind === "class"
    return client.create({
      target: { subjectType: isClass ? subjectTypes.class : subjectTypes.eventType, subjectId: targetId },
      owner: "org",
      metadata,
      code: code || undefined
    })
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const saved = await run(() => attempt(save()), {
      done: link ? "Changes saved" : "Your link is ready",
      onRefused: setError
    })
    if (saved) {
      onClose()
    }
  }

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
        <form className="stack gap-6" onSubmit={(event) => void handleSubmit(event)}>
          {!link && (
            <ChoiceField
              label="Goes to"
              items={targets.map(({ id: value, title }) => ({ value, label: title }))}
              value={targetId}
              onChange={setTargetId}
            />
          )}
          <TextField
            label="Shared on"
            placeholder="Library poster"
            required
            maxLength={60}
            value={sharedOn}
            onChange={setSharedOn}
          />
          {!link && (
            <Field>
              <FieldLabel htmlFor={id}>Address</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>{shownAddress(address)}/s/</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput
                  id={id}
                  placeholder="guitar"
                  pattern={linkCodePattern}
                  title="Letters, numbers, - and _"
                  autoComplete="off"
                  spellCheck={false}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  aria-describedby={`${id}-hint`}
                />
              </InputGroup>
              <FieldDescription id={`${id}-hint`}>Leave it empty and we’ll make one up.</FieldDescription>
            </Field>
          )}
          {error && <FieldError role="alert">{error}</FieldError>}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" aria-disabled={isBusy}>
              {link ? "Save changes" : "Create link"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
