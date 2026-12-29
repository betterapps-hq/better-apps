import { Button, DialogFooter, FieldGroup, ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { LinkIcon, ListOrderedIcon } from "lucide-react"
import { useId, useState } from "react"
import { useAppForm } from "../fields/useAppForm"
import { AddressInput, MomentInputs, NameInput, noQueue, QueueInputs, readAddress } from "./AppFields"
import { moments, toEvents, usualMoments } from "./moments"
import { PinkSheet } from "./PinkSheet"
import { TestDialog } from "./TestDialog"
import { appsOfForm, useWebhookDestinations, type CopyApp } from "./webhooks"

interface AddAppDialogProps {
  formId: string
  onClose: () => void
}

const places = [
  { id: "url", title: "Web address", icon: LinkIcon },
  { id: "queue", title: "Cloudflare queue", icon: ListOrderedIcon }
] as const

/** Sends a form's answers to another app from now on, and then helps to see that they arrive. */
export function AddAppDialog({ formId, onClose }: AddAppDialogProps) {
  const { create, writeError } = useWebhookDestinations(appsOfForm(formId))
  const [place, setPlace] = useState<(typeof places)[number]["id"]>("url")
  const [isMissing, setMissing] = useState(false)
  const [made, setMade] = useState<{ app: CopyApp; secret: string | null } | null>(null)
  const placeLabel = useId()
  const form = useAppForm({
    defaultValues: { url: "", ...noQueue, name: "", ...usualMoments },
    onSubmit: async ({ value }) => {
      const { url, accountId, queueId, apiToken, name, ...ticked } = value
      const isNone = moments.every(({ key }) => !ticked[key])
      setMissing(isNone)
      if (isNone) {
        return
      }
      const added = await create({
        ...(place === "url"
          ? { url: readAddress(url)! }
          : { queue: { type: "cloudflareQueues", accountId, queueId, apiToken } }),
        description: name.trim(),
        events: toEvents(ticked),
        metadata: { form: formId }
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
            <div className="stack gap-2">
              <span id={placeLabel} className="field-name">
                Where it goes
              </span>
              <ToggleGroup
                aria-labelledby={placeLabel}
                value={[place]}
                onValueChange={([picked]) => {
                  const next = places.find(({ id }) => id === picked)
                  if (next) {
                    setPlace(next.id)
                  }
                }}
              >
                {places.map(({ id, title, icon: Icon }) => (
                  <ToggleGroupItem key={id} value={id}>
                    <Icon />
                    {title}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            {place === "url" ? <AddressInput form={form} /> : <QueueInputs form={form} />}
            <NameInput form={form} />
            <MomentInputs form={form} isMissing={isMissing} />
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
