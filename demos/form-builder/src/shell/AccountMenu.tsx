import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { LogOutIcon, UserIcon } from "lucide-react"
import { useState } from "react"
import { PersonAvatar } from "../components/PersonAvatar"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { authClient } from "../session/authClient"
import { useViewer } from "../session/useViewer"
import { AccountDialog } from "./AccountDialog"
import { AppearanceChoice } from "./AppearanceChoice"

/** The signed-in person, with how the app looks to them and a way to sign out. */
export function AccountMenu() {
  const { name, email } = useViewer()
  const [isEditing, setEditing] = useState(false)
  const { writeError, run } = useAction()
  useRefusal(writeError)

  async function signOut() {
    if (await run(() => authClient.signOut())) {
      // A full load, so nothing loaded for them stays in the browser.
      window.location.assign("/sign-in")
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="account-button">
          <PersonAvatar name={name} />
          <span className="visually-hidden">Your account, {name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className="account-menu is-sheet-on-phone">
          <div className="account-who">
            <PersonAvatar name={name} />
            <div className="stack grow">
              <strong className="one-line">{name}</strong>
              <span className="one-line muted small">{email}</span>
            </div>
          </div>
          <DropdownMenuSeparator />
          <AppearanceChoice />
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setEditing(true)}>
            <UserIcon />
            Name and password
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void signOut()}>
            <LogOutIcon />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isEditing && <AccountDialog onClose={() => setEditing(false)} />}
    </>
  )
}
