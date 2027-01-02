import type { PresenceState } from "@better-apps/presence/react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronLeftIcon, MessageSquareIcon, MoonIcon, SunIcon } from "lucide-react"
import type { PageRoomTypes } from "../appTypes"
import type { PageComments } from "../comments/usePageComments"
import { ThemeChoice } from "../components/ThemeChoice"
import { InviteButton } from "../invite/InviteButton"
import { Faces } from "../people/Faces"
import { statusOf } from "../people/peopleStatus"
import type { Someone } from "../people/person"
import { canWrite } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import type { TextStatus } from "../text/textConnection"
import { PageMenu } from "./PageMenu"

interface TopBarProps {
  pageId: string
  text: TextStatus
  here: PresenceState<PageRoomTypes>
  typing: readonly Someone[]
  comments: PageComments
}

const saying: Partial<Record<TextStatus, string>> = {
  saved: "Saved",
  saving: "Saving…",
  reconnecting: "Reconnecting…"
}

export function TopBar({ pageId, text, here, typing, comments }: TopBarProps) {
  const { name, viewer } = useSpace()
  const mayWrite = canWrite({ roles: [viewer.role] })
  const { status } = here.me ?? {}
  const people = [{ userId: viewer.id, name: viewer.name, status: status ?? null }, ...here.others]
  return (
    <header className="top-bar">
      <Link to="/" className="back">
        <ChevronLeftIcon aria-hidden />
        <span className="back-label">{name}</span>
      </Link>
      <span className="text-status" data-trouble={text === "reconnecting" || undefined}>
        {/* Nothing is saved for someone who only reads. */}
        {(mayWrite || text === "reconnecting") && saying[text]}
      </span>
      {/* Only trouble is worth interrupting someone for. */}
      <output className="visually-hidden">{text === "reconnecting" && "Connection lost. Reconnecting…"}</output>
      {here.connection === "open" && here.sends?.cursors && here.others.some((person) => person.userId) && (
        <span className="cursor-route" data-route={here.cursorTransport}>
          <span className="visually-hidden">Cursor connection, </span>
          {here.cursorTransport === "webrtc" ? "WebRTC" : "Managed"}
        </span>
      )}
      <span className="people-status">{statusOf(here, typing)}</span>
      <Faces people={people} viewerId={viewer.id} label="Who’s here" />
      <Button
        variant="ghost"
        className="comments-button"
        aria-expanded={comments.isOpen}
        aria-label={`Comments, ${comments.openCount} open`}
        onClick={comments.isOpen ? comments.close : comments.open}
      >
        <MessageSquareIcon />
        {comments.openCount > 0 && comments.openCount}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" className="on-desktop theme-button" aria-label="Appearance" />}
        >
          <SunIcon className="in-light" />
          <MoonIcon className="in-dark" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={10} className="machine">
          <ThemeChoice />
        </DropdownMenuContent>
      </DropdownMenu>
      {mayWrite && <PageMenu pageId={pageId} />}
      {mayWrite && <InviteButton isCompact />}
    </header>
  )
}
