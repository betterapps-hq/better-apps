import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from "@buildkitgg/shadcn"
import { ChevronsUpDownIcon } from "lucide-react"
import { BrandMark } from "../components/BrandMark"
import { authRequest } from "../session/authRequest"
import { useViewer } from "../session/useViewer"
import { alerts } from "../ui"

/** The studio someone is in, and the others they can switch to. */
export function OrganizationMenu() {
  const { organization, organizations } = useViewer()

  async function switchTo(organizationId: string) {
    const failure = await authRequest("organization/set-active", { organizationId })
    if (failure) {
      alerts.error({ id: "organization", title: failure })
      return
    }
    // A full load, so nothing loaded for the other studio stays in the browser.
    window.location.assign("/")
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" aria-label={`Studio: ${organization.name}`} />}>
            <BrandMark />
            <span className="shell-names">
              <strong>{organization.name}</strong>
              <span>Better Booking</span>
            </span>
            <ChevronsUpDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Your studios</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={organization.id} onValueChange={(id) => void switchTo(String(id))}>
                {organizations.map(({ id, name }) => (
                  <DropdownMenuRadioItem key={id} value={id}>
                    {name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
