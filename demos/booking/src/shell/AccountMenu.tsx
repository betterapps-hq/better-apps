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
import { authRequest } from "../session/authRequest"
import { useViewer } from "../session/useViewer"
import { alerts } from "../ui"
import { AppearanceChoice } from "./AppearanceChoice"

/** The signed-in person, with their appearance and a way to sign out. */
export function AccountMenu() {
  const { name, email } = useViewer()

  async function signOut() {
    const failure = await authRequest("sign-out")
    if (failure) {
      alerts.error({ id: "sign-out", title: failure })
      return
    }
    // A full load, so nothing loaded for them stays in the browser.
    window.location.assign("/sign-in")
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" aria-label={`Account: ${name}`} />}>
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
