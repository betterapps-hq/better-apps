import { Button } from "@buildkitgg/shadcn"
import { PlusIcon, WebhookIcon } from "lucide-react"
import { useState } from "react"
import type { AnswerCopy } from "../server/copies.server"
import type { ResponseDetails } from "../server/responses.server"
import { AddAppDialog } from "./AddAppDialog"
import { AppRow } from "./AppRow"
import { LatestCopies } from "./LatestCopies"
import { useTroubles } from "./useTroubles"
import { appsOfForm, useWebhookDestinations } from "./webhooks"

interface CopiesPageProps {
  formId: string
  /** The form's latest answer, if it has any. */
  latest: ResponseDetails | null
  /** The apps that got it. */
  copies: readonly AnswerCopy[]
}

/** Who gets a copy of each answer. */
export function CopiesPage({ formId, latest, copies }: CopiesPageProps) {
  const { destinations, state, hasMore, loadMore, refresh } = useWebhookDestinations(appsOfForm(formId))
  const troubles = useTroubles()
  const [isAdding, setAdding] = useState(false)
  return (
    <div className="sides">
      <main id="main" className="side-work who-copies" tabIndex={-1}>
        <div className="stack gap-1">
          <h1 className="page-title">Where each answer goes</h1>
          <p className="page-about">
            Every answer is kept here. Everyone below gets a copy
            <span className="only-computer"> when it’s sent, and again if it changes</span>.
          </p>
        </div>
        <section className="card copy-card" aria-labelledby="apps">
          <h2 id="apps" className="copy-card-top">
            <WebhookIcon aria-hidden="true" />
            To another app
          </h2>
          {state === "error" && destinations.length === 0 && (
            <p className="links-missing">
              <span className="grow">Your apps didn’t load.</span>
              <Button variant="outline" className="button-line" onClick={() => void refresh()}>
                Try again
              </Button>
            </p>
          )}
          {destinations.length > 0 && (
            <ul>
              {destinations.map((app) => (
                <AppRow key={app.id} formId={formId} app={app} trouble={troubles.find(({ id }) => id === app.id)} />
              ))}
            </ul>
          )}
          {hasMore && (
            <Button variant="ghost" className="button-pen copy-more" onClick={() => void loadMore()}>
              Show more apps
            </Button>
          )}
          <Button variant="ghost" className="button-pen copy-add" onClick={() => setAdding(true)}>
            <PlusIcon />
            Add an app
            <span className="muted only-computer">With a webhook</span>
          </Button>
        </section>
      </main>
      <LatestCopies latest={latest} copies={copies} />
      {isAdding && <AddAppDialog formId={formId} onClose={() => setAdding(false)} />}
    </div>
  )
}
