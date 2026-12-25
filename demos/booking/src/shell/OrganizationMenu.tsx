import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from "@buildkitgg/shadcn"
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { BrandMark } from "../components/BrandMark"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { authClient } from "../session/authClient"
import { useViewer } from "../session/useViewer"
import { NewOrganizationDialog } from "./NewOrganizationDialog"

/** The organization someone is in, the others they can switch to, and a way to make another. */
export function OrganizationMenu() {
  const { organization, organizations } = useViewer()
  const [isAdding, setAdding] = useState(false)
  const { writeError, run } = useAction()
  useRefusal(writeError)

  async function switchTo(organizationId: string) {
    if (await run(() => authClient.organization.setActive({ organizationId }))) {
      // A full load, so nothing loaded for the other organization stays in the browser.
      window.location.assign("/")
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<SidebarMenuButton size="lg" aria-label={`Organization: ${organization.name}`} />}
          >
            <BrandMark />
            <span className="shell-names">
              <strong>{organization.name}</strong>
              <span>Better Booking</span>
            </span>
            <ChevronsUpDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Your organizations</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={organization.id} onValueChange={(id) => void switchTo(String(id))}>
                {organizations.map(({ id, name }) => (
                  <DropdownMenuRadioItem key={id} value={id}>
                    {name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setAdding(true)}>
              <PlusIcon />
              New organization
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {isAdding && <NewOrganizationDialog onClose={() => setAdding(false)} />}
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
