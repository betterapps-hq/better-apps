import { Button } from "@buildkitgg/shadcn"
import { Link, useNavigate } from "@tanstack/react-router"
import { ChevronLeftIcon, SendIcon, Settings2Icon, WebhookIcon } from "lucide-react"
import { useState } from "react"
import { WebName } from "../components/WebName"
import { announce } from "../lib/announce"
import { focusSoon } from "../lib/focusSoon"
import { useIsNarrow } from "../lib/useIsNarrow"
import { useRefusal } from "../lib/useRefusal"
import { AppSettingsDialog } from "./AppSettingsDialog"
import { inSeconds } from "./attemptWords"
import { CopyList } from "./CopyList"
import { copyRowId } from "./CopyRow"
import { CopyStage } from "./CopyStage"
import { testTypeOf } from "./moments"
import { PausedNote } from "./PausedNote"
import { TestDialog } from "./TestDialog"
import { useAppCopies } from "./useAppCopies"
import { isForAllForms, nameOf, useWebhookDestination, whereIs, type CopyApp } from "./webhooks"

interface AppPageProps {
  formId: string
  app: CopyApp
  /** The copy that someone opened. */
  openId: string | undefined
}

/** An app that gets copies, with everything that went there. */
export function AppPage({ formId, app, openId }: AppPageProps) {
  const { sendTest, update, isPending, writeError } = useWebhookDestination(app.id)
  const list = useAppCopies(app, openId)
  const navigate = useNavigate({ from: "/forms/$formId/copies/$appId" })
  const isNarrow = useIsNarrow()
  const [isSetting, setSetting] = useState(false)
  const [newSecret, setNewSecret] = useState<string | null>(null)
  useRefusal(writeError)
  const isBusy = isPending(app.id)
  const { isReady, copies, missing, opened } = list
  /** The copy that's beside the list, which stays there when it arrives or another one comes in. */
  const [shownId, setShownId] = useState<string | null>(null)
  const inList = (id: string | null) => copies.find(({ copy }) => copy.id === id)
  const firstMissing = missing.find(({ copy }) => inList(copy.id))
  const open = opened ?? inList(shownId) ?? firstMissing ?? copies[0]
  if (isReady && open && open.copy.id !== shownId) {
    setShownId(open.copy.id)
  }

  async function test() {
    const sent = await sendTest({ type: testTypeOf(app) })
    if (!sent) {
      return
    }
    const { attempt, delivery } = sent
    announce(
      attempt.status === "delivered"
        ? `Our test arrived in ${inSeconds(attempt.durationMs)}`
        : "Our test didn’t arrive. Open it to see why."
    )
    if (!isNarrow) {
      void navigate({ search: { copy: delivery.id }, replace: true, resetScroll: false })
    }
  }

  async function turnOn() {
    list.resume()
    await update({ status: "enabled" })
  }

  async function close() {
    await navigate({ search: {}, resetScroll: false })
    if (open) {
      focusSoon(copies.some(({ copy }) => copy.id === open.copy.id) ? copyRowId(open.copy.id) : "main")
    }
  }

  return (
    <div className={`sides answers ${opened ? "is-opened" : ""}`}>
      <main id="main" className="side-work copy-page" tabIndex={-1}>
        <Link to="/forms/$formId/copies" params={{ formId }} className="back-link">
          <ChevronLeftIcon className="icon" />
          Copies
        </Link>
        <div className="copy-page-top">
          <span className="tile is-pink">
            <WebhookIcon />
          </span>
          <div className="stack grow">
            <div className="copy-page-title">
              <h1 className="copy-page-name">{nameOf(app)}</h1>
              {isForAllForms(app) && <span className="pill">All forms</span>}
            </div>
            <p className="muted copy-page-address">
              <WebName>{app.url ? app.url.replace(/^https:\/\//, "") : whereIs(app)}</WebName>
            </p>
          </div>
          <div className="row gap-2 copy-page-actions">
            <Button variant="outline" className="button-line" aria-disabled={isBusy} onClick={() => void test()}>
              <SendIcon />
              Send a test
            </Button>
            <Button variant="outline" className="button-line" onClick={() => setSetting(true)}>
              <Settings2Icon />
              Settings
            </Button>
          </div>
        </div>
        {isReady && (
          <>
            <PausedNote app={app} list={list} isBusy={isBusy} onTurnOn={() => void turnOn()} />
            <CopyList app={app} list={list} openId={open?.copy.id} />
          </>
        )}
      </main>
      {isReady && open ? (
        <CopyStage
          key={open.copy.id}
          {...open}
          app={app}
          isOpened={opened !== undefined}
          onClose={() => void close()}
        />
      ) : (
        <div className="side-stage is-only-wide" />
      )}
      {isSetting && (
        <AppSettingsDialog
          app={app}
          missing={missing}
          missingCount={list.missingCount}
          onNewSecret={(secret) => {
            setSetting(false)
            setNewSecret(secret)
          }}
          onRemoved={() => {
            announce(`${nameOf(app)} is removed`)
            void navigate({ to: "/forms/$formId/copies", params: { formId } })
          }}
          onClose={() => setSetting(false)}
        />
      )}
      {newSecret && <TestDialog app={app} secret={newSecret} onClose={() => setNewSecret(null)} />}
    </div>
  )
}
