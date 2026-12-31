import { Button, DialogFooter, FieldError } from "@buildkitgg/shadcn"
import { refusalWords } from "../lib/refusalWords"
import { PinkSheet } from "./PinkSheet"
import { nameOf, useWebhookDestination, type CopyApp } from "./webhooks"

interface NewSecretDialogProps {
  app: CopyApp
  onMade: (secret: string) => void
  onClose: () => void
}

/** How long the old secret still works, so there's time to put the new one in the app. */
const keptHours = 24

/** Asks before it makes a new secret, since the app needs that one too. */
export function NewSecretDialog({ app, onMade, onClose }: NewSecretDialogProps) {
  const { rotateSecret, isPending, writeError } = useWebhookDestination(app.id)
  const isMaking = isPending(app.id)

  async function make() {
    const secret = await rotateSecret({ keepPreviousHours: keptHours })
    if (secret) {
      onMade(secret.value)
    }
  }

  return (
    <PinkSheet title="Make a new secret?" onClose={onClose}>
      <p>
        You’ll get a new one to put in {nameOf(app)}. The old one keeps working for {keptHours} hours, so nothing gets
        lost while you switch.
      </p>
      {writeError && <FieldError role="alert">{refusalWords(writeError)}</FieldError>}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button aria-disabled={isMaking} onClick={() => void make()}>
          {isMaking ? "Making it" : "Make a new secret"}
        </Button>
      </DialogFooter>
    </PinkSheet>
  )
}
