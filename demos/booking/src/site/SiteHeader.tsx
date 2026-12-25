import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { CalendarPlusIcon, InboxIcon, MenuIcon } from "lucide-react"
import { BrandMark } from "../components/BrandMark"

interface SiteHeaderProps {
  /** The organization's name. */
  name: string
  /** Its place in the address: its slug, or its domain. */
  org: string
}

/** The line over every booking page. */
export function SiteHeader({ name, org }: SiteHeaderProps) {
  return (
    <header className="site-header">
      <Link to="/book/$org" params={{ org }}>
        <BrandMark size="sm" />
        <strong>{name}</strong>
      </Link>
      <Button
        className="push desktop-only"
        variant="ghost"
        size="sm"
        nativeButton={false}
        render={<Link to="/book/$org/bookings" params={{ org }} />}
      >
        Your bookings
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button className="push phone-only" variant="ghost" size="icon" aria-label="Menu" />}
        >
          <MenuIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="site-menu">
          <DropdownMenuItem render={<Link to="/book/$org" params={{ org }} />}>
            <CalendarPlusIcon />
            Book
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link to="/book/$org/bookings" params={{ org }} />}>
            <InboxIcon />
            Your bookings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
