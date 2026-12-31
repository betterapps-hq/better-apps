import { Button, useSidebar } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { MenuIcon } from "lucide-react"
import { BrandMark } from "../components/BrandMark"
import { useViewer } from "../session/useViewer"

/** The line over pages on a phone, where the sidebar is a menu. */
export function HostHeader() {
  const { organization } = useViewer()
  const { setOpenMobile } = useSidebar()
  return (
    <header className="site-header host-header">
      <Link to="/">
        <BrandMark size="sm" />
        <strong>{organization.name}</strong>
      </Link>
      <Button
        variant="ghost"
        size="icon"
        className="push"
        aria-label="Open the menu"
        onClick={() => setOpenMobile(true)}
      >
        <MenuIcon />
      </Button>
    </header>
  )
}
