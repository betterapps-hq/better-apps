import { Button, DialogFooter, FieldError, FieldGroup } from "@buildkitgg/shadcn"
import { CircleAlertIcon, CircleCheckIcon, SendIcon } from "lucide-react"
import { useState } from "react"
import { useAppForm } from "../fields/useAppForm"
import { refusalWords } from "../lib/refusalWords"
import { AddressInput, noQueue, QueueInputs, readAddress } from "./AppFields"
import { inSeconds, whyNotAtAddress, whyNotInQueue } from "./attemptWords"
import { testTypeOf } from "./moments"
import { PinkSheet } from "./PinkSheet"
import { SecretBox } from "./SecretBox"
import { nameOf, useWebhookDestination, type Copy, type CopyApp } from "./webhooks"

type Attempt = NonNullable<Copy["lastAttempt"]>

interface TestDialogProps {
  app: CopyApp
  /** The app's new secret, which nobody can read later. A queue has none. */
  secret: string | null
  onClose: () => void
}

/** What's left to do once an app has a new secret: put it there, and see that something arrives. */
export function TestDialog({ app, secret, onClose }: TestDialogProps) {
  const { sendTest, isPending, writeError } = useWebhookDestination(app.id)
  const [last, setLast] = useState<Attempt | null>(null)
  const name = nameOf(app)
  const isSending = isPending(app.id)

  async function test() {
    const sent = await sendTest({ type: testTypeOf(app) })
    if (sent) {
      setLast(sent.attempt)
    }
  }

  if (last?.status === "failed") {
    return <FailedTest app={app} secret={secret} last={last} onTest={test} onClose={onClose} />
  }
  if (last) {
    return (
      <PinkSheet title="It works" onClose={onClose}>
        <output className="test-arrived">
          <CircleCheckIcon className="icon" />
          Our test arrived in {inSeconds(last.durationMs)}.
        </output>
        <p>From now on, every answer goes to {name} the moment it comes in.</p>
        {secret && (
          <>
            <p className="muted">If you haven’t put this in {name} yet, copy it now. We won’t show it again.</p>
            <SecretBox secret={secret} isQuiet />
          </>
        )}
        <DialogFooter>
          <Button onClick={onClose}>Finish</Button>
        </DialogFooter>
      </PinkSheet>
    )
  }
  return (
    <PinkSheet title="One more step" onClose={onClose}>
      {secret ? (
        <>
          <p>
            Put this secret in {name}, then send a test. The app uses it to check that answers really come from you. We
            won’t show it again.
          </p>
          <SecretBox secret={secret} />
        </>
      ) : (
        <p>Send a test to see that answers arrive in {name}.</p>
      )}
      {writeError && <FieldError role="alert">{refusalWords(writeError)}</FieldError>}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Finish without a test
        </Button>
        <Button variant="outline" className="button-line" aria-disabled={isSending} onClick={() => void test()}>
          <SendIcon />
          {isSending ? "Sending it" : "Send a test"}
        </Button>
      </DialogFooter>
    </PinkSheet>
  )
}

interface FailedTestProps extends TestDialogProps {
  last: Attempt
  onTest: () => Promise<void>
}

/** Why a test didn't arrive, with what's likely wrong there to put right. */
function FailedTest({ app, secret, last, onTest, onClose }: FailedTestProps) {
  const { destination, update, writeError } = useWebhookDestination(app.id)
  const { url, queue } = destination ?? app
  const { about, said, isAboutSecret } = queue ? whyNotInQueue(last) : whyNotAtAddress(last)
  const form = useAppForm({
    defaultValues: { url: url ?? "", ...noQueue, ...(queue && { accountId: queue.accountId, queueId: queue.queueId }) },
    onSubmit: async ({ value }) => {
      const { accountId, queueId, apiToken } = value
      const place = queue
        ? { queue: { type: "cloudflareQueues" as const, accountId, queueId, apiToken } }
        : { url: readAddress(value.url)! }
      if (await update(place)) {
        await onTest()
      }
    }
  })
  return (
    <PinkSheet title="Our test didn’t arrive" onClose={onClose}>
      <form.AppForm>
        <form.Form>
          <FieldGroup>
            <p>{about}</p>
            <div className={`stack gap-2 ${isAboutSecret ? "" : "is-wrong-place"}`}>
              {queue ? <QueueInputs form={form} /> : <AddressInput form={form} />}
              <p className="test-said" role="alert">
                <CircleAlertIcon className="icon" />
                {queue ? "Cloudflare" : nameOf(app)} {said}
              </p>
            </div>
            {secret && isAboutSecret && <SecretBox secret={secret} isQuiet />}
            <form.Refusal error={writeError} />
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Leave it for now
              </Button>
              <form.Submit busy="Sending it">Save and test again</form.Submit>
            </DialogFooter>
          </FieldGroup>
        </form.Form>
      </form.AppForm>
    </PinkSheet>
  )
}
