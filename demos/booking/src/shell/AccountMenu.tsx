import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from "@buildkitgg/shadcn"
import { ChevronsUpDownIcon, LogOutIcon } from "lucide-react"
import { PersonAvatar } from "../components/PersonAvatar"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { authClient } from "../session/authClient"
import { useViewer } from "../session/useViewer"
import { AppearanceChoice } from "./AppearanceChoice"

/** The signed-in person, with their appearance and a way to sign out. */
export function AccountMenu() {
  const { name, email } = useViewer()
  const { writeError, run } = useAction()
  useRefusal(writeError)

  async function signOut() {
    if (await run(() => authClient.signOut())) {
      // A full load, so nothing loaded for them stays in the browser.
      window.location.assign("/sign-in")
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <span className="visually-hidden">Account:</span>
            <PersonAvatar name={name} />
            <span className="shell-names">
              <strong>{name}</strong>
              <span>{email}</span>
            </span>
            <ChevronsUpDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <AppearanceChoice />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut()}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
