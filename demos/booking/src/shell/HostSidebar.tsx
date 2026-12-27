import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar
} from "@buildkitgg/shadcn"
import { Link, useLocation } from "@tanstack/react-router"
import { CalendarDaysIcon, Clock3Icon, GlobeIcon, InboxIcon, LinkIcon, MapPinIcon, ShapesIcon } from "lucide-react"
import { useToConfirm } from "../bookings/useToConfirm"
import { AccountMenu } from "./AccountMenu"
import { OrganizationMenu } from "./OrganizationMenu"

const pages = [
  { to: "/", title: "Calendar", icon: CalendarDaysIcon, under: [] },
  { to: "/bookings", title: "Bookings", icon: InboxIcon, under: ["/bookings"] },
  { to: "/event-types", title: "Event types", icon: ShapesIcon, under: ["/event-types", "/classes"] },
  { to: "/locations", title: "Locations", icon: MapPinIcon, under: ["/locations"] },
  { to: "/availability", title: "Availability", icon: Clock3Icon, under: ["/availability"] },
  { to: "/links", title: "Links", icon: LinkIcon, under: ["/links"] },
  { to: "/domains", title: "Domains", icon: GlobeIcon, under: ["/domains"] }
] as const

export function HostSidebar() {
  const toConfirm = useToConfirm()
  const { pathname } = useLocation()
  const { setOpenMobile } = useSidebar()
  return (
    <Sidebar collapsible="offcanvas">
      <SidebarHeader>
        <OrganizationMenu />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          <SidebarGroup>
            <SidebarMenu>
              {pages.map(({ to, title, icon: Icon, under }) => (
                <SidebarMenuItem key={to}>
                  <SidebarMenuButton
                    isActive={pathname === to || under.some((path) => pathname.startsWith(path))}
                    render={<Link to={to} onClick={() => setOpenMobile(false)} />}
                  >
                    <Icon />
                    <span>{title}</span>
                  </SidebarMenuButton>
                  {to === "/bookings" && toConfirm && (
                    <SidebarMenuBadge>
                      {toConfirm} <span className="visually-hidden">to confirm</span>
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <AccountMenu />
      </SidebarFooter>
    </Sidebar>
  )
}
