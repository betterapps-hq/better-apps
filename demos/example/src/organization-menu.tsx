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
import { BrandMark } from "./brand-mark"
import { NewOrganizationDialog } from "./new-organization-dialog"
import type { OrganizationSummary } from "./organizations.server"
import { useSwitchOrganization } from "./use-switch-organization"

interface OrganizationMenuProps {
  /** The one they're in. */
  organization: OrganizationSummary
  /** Every one they can switch to, that one included. */
  organizations: readonly OrganizationSummary[]
}

/** The organization someone is in, the others they can switch to, and a way to make another. */
export function OrganizationMenu({ organization, organizations }: OrganizationMenuProps) {
  const [isAdding, setAdding] = useState(false)
  const { switchTo } = useSwitchOrganization()

  function handleSwitch(organizationId: string) {
    if (organizationId !== organization.id) {
      void switchTo(organizationId)
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <BrandMark />
            <span className="brand-text">
              <strong>
                <span className="visually-hidden">Organization: </span>
                {organization.name}
              </strong>{" "}
              <span>Better Invoices</span>
            </span>
            <ChevronsUpDownIcon className="menu-chevron" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Your organizations</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={organization.id} onValueChange={handleSwitch}>
                {organizations.map(({ id, name }) => (
                  <DropdownMenuRadioItem key={id} value={id} closeOnClick>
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
        <NewOrganizationDialog open={isAdding} onOpenChange={setAdding} />
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
