import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { ChevronsUpDownIcon, PlusIcon, SettingsIcon } from "lucide-react"
import { useState } from "react"
import { BrandMark } from "../components/BrandMark"
import { Logo } from "../components/Logo"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { count } from "../lib/words"
import { authClient } from "../session/authClient"
import { useViewer } from "../session/useViewer"
import { NewOrganizationDialog } from "./NewOrganizationDialog"

/** The organization someone is in, the others they can switch to, and a way to make another. */
export function OrganizationMenu() {
  const { organization, organizations, isManager } = useViewer()
  const [isAdding, setAdding] = useState(false)
  const { writeError, run } = useAction()
  useRefusal(writeError)

  async function switchTo(organizationId: string) {
    if (organizationId === organization.orgId) {
      return
    }
    if (await run(() => authClient.organization.setActive({ organizationId }))) {
      // A full load, so nothing loaded for the other organization stays in the browser.
      window.location.assign("/")
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="top-button">
          <BrandMark />
          <span className="visually-hidden">Organization:</span>
          <span className="top-name one-line">{organization.name}</span>
          <ChevronsUpDownIcon className="icon" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={8} className="organization-menu is-sheet-on-phone">
          <p className="menu-title">Your organizations</p>
          <DropdownMenuRadioGroup value={organization.orgId} onValueChange={(id) => void switchTo(String(id))}>
            {organizations.map(({ id, name, logoUrl, people }) => (
              <DropdownMenuRadioItem key={id} value={id} closeOnClick>
                <Logo name={name} logoUrl={logoUrl} />
                <span className="stack grow">
                  <span className="one-line">{name}</span>
                  <span className="muted small organization-people">{count(people, "person", "people")}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {isManager && (
            <DropdownMenuItem render={<Link to="/settings" />}>
              <SettingsIcon />
              Organization settings
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="is-pen" onClick={() => setAdding(true)}>
            <PlusIcon />
            New organization
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isAdding && <NewOrganizationDialog onClose={() => setAdding(false)} />}
    </>
  )
}
