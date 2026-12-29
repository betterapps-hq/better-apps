import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { KeyRoundIcon } from "lucide-react"
import { useState } from "react"
import { useAppForm } from "../fields/useAppForm"
import { announce } from "../lib/announce"
import { joinNames } from "../lib/words"
import { modals } from "../ui"
import { AddressInput, MomentInputs, NameInput, noQueue, QueueInputs, readAddress } from "./AppFields"
import { isNoneTicked, toEvents, toTicked } from "./moments"
import { NewSecretDialog } from "./NewSecretDialog"
import { PinkSheet } from "./PinkSheet"
import type { ListedCopy } from "./useAppCopies"
import { isForAllForms, nameOf, useWebhookDestination, type CopyApp } from "./webhooks"

interface AppSettingsDialogProps {
  app: CopyApp
  /** What won't be sent again once it's removed. */
  missing: readonly ListedCopy[]
  onNewSecret: (secret: string) => void
  onRemoved: () => void
  onClose: () => void
}

/** How many copies a sentence names, before it only counts them. */
const mostNamed = 3

/** What removing an app means, also for what it doesn't have yet. */
function whatIsLost(app: CopyApp, missing: readonly ListedCopy[]): string {
  const isForAll = isForAllForms(app)
  const stops = isForAll ? "It stops getting answers to all your forms" : "It stops getting answers"
  const late = new Map(missing.flatMap(({ note }) => (note?.number ? [[note.responseId, note.number]] : [])))
  if (late.size === 0) {
    return `${stops}.`
  }
  // Each form counts its own answers, so a number doesn't say which one it is when there are more forms.
  const isNamed = !isForAll && late.size <= mostNamed
  const counted = late.size === 1 ? "the one that’s missing" : `the ${late.size} that are missing`
  const numbers = [...late.values()].sort((one, other) => one - other)
  return `${stops}, and ${isNamed ? joinNames(numbers.map((n) => `No. ${n}`)) : counted} won’t be sent again.`
}

/** Changes what an app is called, where it is and what it hears of. */
export function AppSettingsDialog({ app, missing, onNewSecret, onRemoved, onClose }: AppSettingsDialogProps) {
  const { update, remove, writeError } = useWebhookDestination(app.id)
  const { queue } = app
  const name = nameOf(app)
  const isForAll = isForAllForms(app)
  const [isMissing, setMissing] = useState(false)
  const [isRenewing, setRenewing] = useState(false)
  const form = useAppForm({
    defaultValues: {
      name,
      url: app.url ?? "",
      ...noQueue,
      ...(queue && { accountId: queue.accountId, queueId: queue.queueId }),
      ...toTicked(app)
    },
    onSubmit: async ({ value }) => {
      const { url, accountId, queueId, apiToken, name: typed, ...ticked } = value
      const isNone = isNoneTicked(ticked, isForAll)
      setMissing(isNone)
      if (isNone) {
        return
      }
      // Without a token it's what was shown, which changes nothing.
      const place = queue
        ? { queue: { type: "cloudflareQueues" as const, accountId, queueId, ...(apiToken && { apiToken }) } }
        : { url: readAddress(url)! }
      const saved = await update({
        ...place,
        description: typed.trim(),
        events: toEvents(ticked, isForAll, app.events)
      })
      if (saved) {
        announce("Changes saved")
        onClose()
      }
    }
  })

  async function askToRemove() {
    const isMeant = await modals.confirm({
      title: `Remove ${name}?`,
      description: `${whatIsLost(app, missing)} Everything it already has stays there.`,
      confirmLabel: "Remove it",
      cancelLabel: "Cancel"
    })
    if (isMeant && (await remove())) {
      onRemoved()
    }
  }

  if (isRenewing) {
    return <NewSecretDialog app={app} onMade={onNewSecret} onClose={() => setRenewing(false)} />
  }
  return (
    <PinkSheet title={`${name} settings`} onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <NameInput form={form} />
            {queue ? <QueueInputs form={form} hasToken /> : <AddressInput form={form} />}
            <MomentInputs form={form} isForAll={isForAll} isMissing={isMissing} />
            {!queue && (
              <div className="secret-row">
                <KeyRoundIcon className="icon" />
                <div className="stack grow">
                  <strong>Its secret</strong>
                  <span className="muted small">Lost it, or someone saw it?</span>
                </div>
                <Button variant="outline" className="button-line button-sm" onClick={() => setRenewing(true)}>
                  Make a new one
                </Button>
              </div>
            )}
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="destructive" className="button-bad footer-remove" onClick={() => void askToRemove()}>
                Remove
              </Button>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit busy="Saving">Save</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </PinkSheet>
  )
}
