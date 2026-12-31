import { Button, DialogFooter, FieldGroup, ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { FilesIcon, FileTextIcon, LinkIcon, ListOrderedIcon, type LucideIcon } from "lucide-react"
import { useId, useState } from "react"
import { useAppForm } from "../fields/useAppForm"
import { AddressInput, MomentInputs, NameInput, noQueue, QueueInputs, readAddress } from "./AppFields"
import { isNoneTicked, toEvents, usualMoments } from "./moments"
import { PinkSheet } from "./PinkSheet"
import { TestDialog } from "./TestDialog"
import { appsOfForm, useWebhookDestinations, type CopyApp } from "./webhooks"
import { everyForm } from "./webhookSettings"

interface AddAppDialogProps {
  formId: string
  onClose: () => void
}

const places = [
  { id: "url", title: "Web address", icon: LinkIcon },
  { id: "queue", title: "Cloudflare queue", icon: ListOrderedIcon }
] as const

const reaches = [
  { id: "one", title: "Only this form", icon: FileTextIcon },
  { id: "all", title: "All forms", icon: FilesIcon }
] as const

interface ChoiceProps<TId extends string> {
  label: string
  options: readonly { id: TId; title: string; icon: LucideIcon }[]
  value: TId
  onChange: (value: TId) => void
}

/** One of two things side by side. One of them is always picked. */
function Choice<TId extends string>({ label, options, value, onChange }: ChoiceProps<TId>) {
  const labelId = useId()
  return (
    <div className="stack gap-2">
      <span id={labelId} className="field-name">
        {label}
      </span>
      <ToggleGroup
        aria-labelledby={labelId}
        value={[value]}
        onValueChange={([picked]) => {
          const next = options.find(({ id }) => id === picked)
          if (next) {
            onChange(next.id)
          }
        }}
      >
        {options.map(({ id, title, icon: Icon }) => (
          <ToggleGroupItem key={id} value={id}>
            <Icon />
            {title}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}

/** Sends the answers to a form, or to all of them, to another app from now on, and then helps to see that they arrive. */
export function AddAppDialog({ formId, onClose }: AddAppDialogProps) {
  const { create, writeError } = useWebhookDestinations(appsOfForm(formId))
  const [place, setPlace] = useState<(typeof places)[number]["id"]>("url")
  const [reach, setReach] = useState<(typeof reaches)[number]["id"]>("one")
  const isForAll = reach === "all"
  const [isMissing, setMissing] = useState(false)
  const [made, setMade] = useState<{ app: CopyApp; secret: string | null } | null>(null)
  const form = useAppForm({
    defaultValues: { url: "", ...noQueue, name: "", ...usualMoments },
    onSubmit: async ({ value }) => {
      const { url, accountId, queueId, apiToken, name, ...ticked } = value
      const isNone = isNoneTicked(ticked, isForAll)
      setMissing(isNone)
      if (isNone) {
        return
      }
      const added = await create({
        ...(place === "url"
          ? { url: readAddress(url)! }
          : { queue: { type: "cloudflareQueues", accountId, queueId, apiToken } }),
        description: name.trim(),
        events: toEvents(ticked, isForAll),
        metadata: { form: isForAll ? everyForm : formId }
      })
      if (added) {
        setMade({ app: added.destination, secret: added.secret?.value ?? null })
      }
    }
  })

  if (made) {
    return <TestDialog {...made} onClose={onClose} />
  }
  return (
    <PinkSheet title="Send answers to another app" onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <p className="muted">We’ll send every answer there the moment it comes in.</p>
            <Choice label="Where it goes" options={places} value={place} onChange={setPlace} />
            <Choice label="Which forms" options={reaches} value={reach} onChange={setReach} />
            {place === "url" ? <AddressInput form={form} /> : <QueueInputs form={form} />}
            <NameInput form={form} />
            <MomentInputs form={form} isForAll={isForAll} isMissing={isMissing} />
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Adding it">Add the app</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </PinkSheet>
  )
}
