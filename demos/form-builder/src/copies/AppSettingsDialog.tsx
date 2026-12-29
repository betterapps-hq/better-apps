import { Button, DialogFooter, FieldGroup } from "@buildkitgg/shadcn"
import { KeyRoundIcon } from "lucide-react"
import { useState } from "react"
import { useAppForm } from "../fields/useAppForm"
import { announce } from "../lib/announce"
import { joinNames } from "../lib/words"
import { modals } from "../ui"
import { responseOf } from "./aboutCopy"
import { AddressInput, MomentInputs, NameInput, noQueue, QueueInputs, readAddress } from "./AppFields"
import { isNoneTicked, toEvents, toTicked } from "./moments"
import { NewSecretDialog } from "./NewSecretDialog"
import { PinkSheet } from "./PinkSheet"
import type { ListedCopy } from "./useAppCopies"
import { isForAllForms, nameOf, useWebhookDestination, type CopyApp } from "./webhooks"

interface AppSettingsDialogProps {
  app: CopyApp
  /** What won't be sent again once it's removed, as far as it's read. */
  missing: readonly ListedCopy[]
  /** How many those are in all. */
  missingCount: number
  onNewSecret: (secret: string) => void
  onRemoved: () => void
  onClose: () => void
}

/** How many copies a sentence names, before it only counts them. */
const mostNamed = 3

/** What removing an app means, also for what it doesn't have yet. */
function whatIsLost({ app, missing, missingCount }: Pick<AppSettingsDialogProps, "app" | "missing" | "missingCount">) {
  const isForAll = isForAllForms(app)
  const stops = isForAll ? "It stops getting answers to all your forms" : "It stops getting answers"
  const late = new Map(missing.map(({ copy, about }) => [responseOf(copy), about.answer?.number]))
  // What happened to the form itself isn't an answer.
  late.delete(null)
  if (late.size === 0) {
    return `${stops}.`
  }
  // Each form counts its own answers, so a number doesn't say which one it is when there are more forms.
  const numbers = [...late.values()].filter((number) => typeof number === "number")
  const isNamed = !isForAll && late.size <= mostNamed && numbers.length === late.size
  const amount = missing.length < missingCount ? missingCount : late.size
  const counted = amount === 1 ? "the one that’s missing" : `the ${amount.toLocaleString("en-US")} that are missing`
  const names = numbers.toSorted((one, other) => one - other).map((number) => `No. ${number}`)
  return `${stops}, and ${isNamed ? joinNames(names) : counted} won’t be sent again.`
}

/** Changes what an app is called, where it is and what it hears of. */
export function AppSettingsDialog(props: AppSettingsDialogProps) {
  const { app, onNewSecret, onRemoved, onClose } = props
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
      description: `${whatIsLost(props)} Everything it already has stays there.`,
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
