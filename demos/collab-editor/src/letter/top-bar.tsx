import type { PresenceState } from "@better-apps/presence/react"
import { Link } from "@tanstack/react-router"
import { ChevronLeft } from "lucide-react"
import { PeopleHere } from "../people/people-here"
import { statusOf } from "../people/people-status"
import type { LetterTypes, Someone } from "../people/person"
import type { TextStatus } from "../text/text-connection"
import { CopyLinkButton } from "./copy-link-button"

interface TopBarProps {
  text: TextStatus
  here: PresenceState<LetterTypes>
  typing: readonly Someone[]
}

const saying: Partial<Record<TextStatus, string>> = {
  saved: "Saved",
  saving: "Saving…",
  reconnecting: "Reconnecting…"
}

export function TopBar({ text, here, typing }: TopBarProps) {
  return (
    <header className="top-bar">
      <Link to="/" className="back">
        <ChevronLeft aria-hidden />
        <span className="back-label">Letters</span>
      </Link>
      <span className="text-status" data-trouble={text === "reconnecting" || undefined}>
        {saying[text]}
      </span>
      {/* Only trouble is worth interrupting someone for. */}
      <output className="visually-hidden">{text === "reconnecting" && "Connection lost. Reconnecting…"}</output>
      <span className="people-status">{statusOf(here, typing)}</span>
      <PeopleHere me={here.me} others={here.others} />
      <CopyLinkButton />
    </header>
  )
}
