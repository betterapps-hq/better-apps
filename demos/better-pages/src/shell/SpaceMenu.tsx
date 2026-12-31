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
import { Link } from "@tanstack/react-router"
import { ChevronsUpDownIcon, PlusIcon } from "lucide-react"
import { BrandMark } from "../components/BrandMark"
import { openSpace } from "../spaces/spaces.functions"
import { useSpace } from "../spaces/useSpace"

/** The space that's open, and the viewer's others. */
export function SpaceMenu() {
  const { id, name, spaces, viewer } = useSpace()

  async function open(spaceId: string) {
    if (spaceId !== id && (await openSpace({ data: { spaceId } }))) {
      // A full load, so nothing loaded in the last space stays in the browser.
      window.location.assign("/")
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <BrandMark />
            <span className="sr-only">Space: </span>
            <span className="two-lines">
              <strong>{name}</strong>
              <span>Better Pages</span>
            </span>
            <ChevronsUpDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Your spaces</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={id} onValueChange={(picked) => void open(String(picked))}>
                {spaces.map((space) => (
                  <DropdownMenuRadioItem key={space.id} value={space.id} closeOnClick>
                    {space.name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            {viewer.email !== null && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link to="/new-space" />}>
                  <PlusIcon />
                  Start a space
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
