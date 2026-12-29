import { Link } from "@tanstack/react-router"
import { ChevronRightIcon, WebhookIcon } from "lucide-react"
import { WebName } from "../components/WebName"
import type { CopyTrouble } from "../server/copies.server"
import { countMissing, notArrived } from "./troubleWords"
import { isForAllForms, nameOf, whereIs, type CopyApp } from "./webhooks"

interface AppRowProps {
  formId: string
  app: CopyApp
  /** What it misses, if it does. */
  trouble: CopyTrouble | undefined
}

/** One app that gets copies, which leads to all of them. */
export function AppRow({ formId, app, trouble }: AppRowProps) {
  const missing = countMissing(trouble ? [trouble] : [])
  const isOff = app.status !== "enabled"
  return (
    <li>
      <Link to="/forms/$formId/copies/$appId" params={{ formId, appId: app.id }} className="copy-app">
        <span className="tile is-pink">
          <WebhookIcon />
        </span>
        <span className="copy-app-words">
          <strong className="one-line">{nameOf(app)}</strong>
          <span className="muted copy-app-place">
            <WebName>{whereIs(app)}</WebName>
          </span>
        </span>
        <span className="copy-app-marks">
          {isForAllForms(app) && <span className="pill">All forms</span>}
          {isOff && <span className="pill is-bad has-dot">{app.status === "paused" ? "Paused" : "Turned off"}</span>}
          {!isOff && missing.amount > 0 && <span className="pill is-bad has-dot">{notArrived(missing.words)}</span>}
        </span>
        <ChevronRightIcon className="icon muted" />
      </Link>
    </li>
  )
}
