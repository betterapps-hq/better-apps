import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem
} from "@buildkitgg/shadcn"
import { Link, useLocation } from "@tanstack/react-router"
import { AtSignIcon, HouseIcon, PlusIcon, SearchIcon } from "lucide-react"
import { ThemeSwitch } from "../components/ThemeSwitch"
import { titleOf } from "../pages/page"
import { useCreatePage } from "../pages/useCreatePage"
import { Faces } from "../people/Faces"
import { canWrite } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { AccountMenu } from "./AccountMenu"
import { SpaceMenu } from "./SpaceMenu"
import { useSearch } from "./useSearch"

/** The space's name, its screens, its pages with who's in each, and the viewer. */
export function AppSidebar() {
  const { viewer, pages, mentions } = useSpace()
  const { others } = useSpaceRoom()
  const { pathname } = useLocation()
  const openSearch = useSearch()
  const { isBusy, create } = useCreatePage()
  const newMentions = mentions.filter(({ isNew }) => isNew).length
  return (
    <Sidebar collapsible="none" className="app-sidebar">
      <SidebarHeader>
        <SpaceMenu />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          <SidebarGroup>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton isActive={pathname === "/"} render={<Link to="/" />}>
                  <HouseIcon />
                  Home
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={openSearch}>
                  <SearchIcon />
                  Search
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton isActive={pathname === "/mentions"} render={<Link to="/mentions" />}>
                  <AtSignIcon />
                  Mentions
                </SidebarMenuButton>
                {newMentions > 0 && (
                  <SidebarMenuBadge>
                    {newMentions} <span className="visually-hidden">new</span>
                  </SidebarMenuBadge>
                )}
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>Pages</SidebarGroupLabel>
            {canWrite({ roles: [viewer.role] }) && (
              <SidebarGroupAction aria-label="New page" aria-disabled={isBusy} onClick={() => void create()}>
                <PlusIcon />
              </SidebarGroupAction>
            )}
            <SidebarMenu className="page-links">
              {pages.map((page) => (
                <SidebarMenuItem key={page.id}>
                  <SidebarMenuButton render={<Link to="/pages/$pageId" params={{ pageId: page.id }} />}>
                    <span className="page-link-title">{titleOf(page)}</span>
                    <Faces
                      label="Has it open"
                      size="tiny"
                      most={3}
                      people={others.filter(({ metadata }) => metadata?.pageId === page.id)}
                    />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <ThemeSwitch />
        <AccountMenu />
      </SidebarFooter>
    </Sidebar>
  )
}
