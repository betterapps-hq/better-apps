import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronsUpDownIcon, LogOutIcon, UserPlusIcon } from "lucide-react"
import { Face } from "../people/Face"
import { useSpace } from "../spaces/useSpace"
import { signOut } from "./signOut"

/** Who's signed in, and a way out. A guest can make an account here, and keeps the space. */
export function AccountMenu() {
  const { viewer } = useSpace()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Face person={{ userId: viewer.id, name: viewer.name }} />
            <span className="sr-only">Account: </span>
            <span className="two-lines">
              <strong>{viewer.name}</strong>
              <span>{viewer.email ?? "Guest"}</span>
            </span>
            <ChevronsUpDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            {viewer.email === null && (
              <DropdownMenuItem render={<Link to="/sign-up" />}>
                <UserPlusIcon />
                Create an account
              </DropdownMenuItem>
            )}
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
