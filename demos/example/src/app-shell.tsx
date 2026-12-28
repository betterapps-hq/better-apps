import { createWorkflowHooks } from "@better-apps/approval-workflows/react"
import {
  Avatar,
  AvatarFallback,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  Toaster,
  TooltipProvider
} from "@buildkitgg/shadcn"
import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { ModalRenderer } from "@buildkitgg/shadcn-modals-manager"
import { useTheme, type Theme } from "@buildkitgg/shadcn-theme"
import { Link, useLocation, useMatch } from "@tanstack/react-router"
import {
  ArrowLeftIcon,
  ChevronsUpDownIcon,
  FileTextIcon,
  GlobeIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  NotebookPenIcon,
  SunIcon,
  WebhookIcon
} from "lucide-react"
import { useEffect, type ReactNode } from "react"
import type { App } from "./app-types"
import { BrandMark } from "./brand-mark"
import { OrganizationMenu } from "./organization-menu"
import type { OrganizationSummary } from "./organizations.server"
import { alerts, modals, theme } from "./ui"
import { useOrganizationCheck } from "./use-organization-check"
import { useViewer } from "./viewer"
import type { Viewer } from "./viewer.functions"

const { useWorkflowInboxCount } = createWorkflowHooks<App>()

/** The initials of a name, for avatars. */
export function initials(name: string | null | undefined) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : (words[0]?.slice(0, 2) ?? "?")).toUpperCase()
}

/** What every page sits in. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      <Frame>{children}</Frame>
    </AppProviders>
  )
}

/** What every part of a page needs around it: the appearance, tooltips, dialogs and short messages. */
export function AppProviders({ children }: { children: ReactNode }) {
  // Applies the saved appearance to the document, and follows the system's while that's the choice.
  useEffect(() => theme.start(), [])
  return (
    <TooltipProvider>
      {children}
      <ModalRenderer manager={modals} />
      <Toaster />
    </TooltipProvider>
  )
}

/** What shows around a page, which depends on who it's for. The sign-in page has the screen to itself. */
function Frame({ children }: { children: ReactNode }) {
  const viewer = useViewer()
  if (useMatch({ from: "/sign-in", shouldThrow: false })) {
    return (
      <main id="main" tabIndex={-1}>
        {children}
      </main>
    )
  }
  return viewer?.organization ? (
    <OrganizationFrame viewer={viewer} organization={viewer.organization}>
      {children}
    </OrganizationFrame>
  ) : (
    <VisitorFrame isSignedIn={viewer !== null}>{children}</VisitorFrame>
  )
}

interface OrganizationFrameProps {
  viewer: Viewer
  organization: OrganizationSummary
  children: ReactNode
}

/**
 * The app's frame: a sidebar with the organization, the app's sections and the signed-in person, and a header over each
 * page.
 */
function OrganizationFrame({ viewer, organization, children }: OrganizationFrameProps) {
  useOrganizationCheck(organization.id)
  return (
    <SidebarProvider>
      <AppSidebar viewer={viewer} organization={organization} />
      <SidebarInset id="main" tabIndex={-1}>
        <header className="app-header">
          <SidebarTrigger />
          <BackLink />
        </header>
        <div className="page">
          <AlertRegion manager={alerts} label="Messages" />
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

/** The frame for someone who isn't in an organization, who only gets to what was shared with them until they are. */
function VisitorFrame({ isSignedIn, children }: { isSignedIn: boolean; children: ReactNode }) {
  const { href } = useLocation()
  return (
    <div className="visitor">
      <header className="app-header">
        <BrandMark />
        <strong>Better Invoices</strong>
        {isSignedIn ? (
          <Button variant="outline" size="sm" onClick={() => void signOut(href)}>
            Sign out
          </Button>
        ) : (
          <Button
            render={<Link to="/sign-in" search={{ redirect: href }} />}
            nativeButton={false}
            variant="outline"
            size="sm"
          >
            Sign in
          </Button>
        )}
      </header>
      <main id="main" tabIndex={-1} className="page">
        <AlertRegion manager={alerts} label="Messages" />
        {children}
      </main>
    </div>
  )
}

/** How many invoices are waiting on the signed-in person's approval, beside the link to them. */
function WaitingCount() {
  const { count } = useWorkflowInboxCount()
  return count > 0 ? (
    <SidebarMenuBadge>
      {count} <span className="visually-hidden">waiting for you</span>
    </SidebarMenuBadge>
  ) : null
}

function AppSidebar({ viewer, organization }: Omit<OrganizationFrameProps, "children">) {
  const { pathname } = useLocation()
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <OrganizationMenu organization={organization} organizations={viewer.organizations} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Billing</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={pathname.startsWith("/invoices")}
                  render={<Link to="/invoices" />}
                  tooltip="Invoices"
                >
                  <FileTextIcon />
                  <span>Invoices</span>
                </SidebarMenuButton>
                <WaitingCount />
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Organization</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton isActive={pathname === "/notes"} render={<Link to="/notes" />} tooltip="Notes">
                  <NotebookPenIcon />
                  <span>Notes</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={pathname === "/settings/domains"}
                  render={<Link to="/settings/domains" />}
                  tooltip="Domains"
                >
                  <GlobeIcon />
                  <span>Domains</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={pathname.startsWith("/settings/webhooks")}
                  render={<Link to="/settings/webhooks" />}
                  tooltip="Webhooks"
                >
                  <WebhookIcon />
                  <span>Webhooks</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <AccountMenu viewer={viewer} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

/** The way back to the list from an invoice, a webhook or a connected system. Every page says what it is in its own heading. */
function BackLink() {
  const invoice = useMatch({ from: "/invoices/$invoiceId", shouldThrow: false })
  const webhook = useMatch({ from: "/settings/webhooks/$destinationId", shouldThrow: false })
  const connection = useMatch({ from: "/settings/webhooks/connections/$connectionId", shouldThrow: false })
  if (!invoice && !webhook && !connection) {
    return null
  }
  return (
    <Link to={invoice ? "/invoices" : "/settings/webhooks"} className="back-link">
      <ArrowLeftIcon aria-hidden="true" />
      {invoice ? "All invoices" : "All webhooks"}
    </Link>
  )
}

const themeChoices: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: "light", label: "Light", icon: <SunIcon /> },
  { value: "dark", label: "Dark", icon: <MoonIcon /> },
  { value: "system", label: "System", icon: <MonitorIcon /> }
]

/** Ends the session, then opens a page for someone signed out. */
async function signOut(returnTo: string) {
  const response = await fetch("/api/auth/sign-out", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  }).catch(() => null)
  if (!response?.ok) {
    alerts.error({ id: "sign-out", title: "Sign-out failed", body: "Check your connection and try again." })
    return
  }
  // A full load, so nothing loaded for the signed-in person stays in the browser's stores. It leads to the sign-in page,
  // unless a link shares this one.
  window.location.assign(returnTo)
}

/** The signed-in person, with their appearance and a way to sign out. */
function AccountMenu({ viewer }: { viewer: Viewer }) {
  const { href } = useLocation()
  const { theme: preference, setTheme } = useTheme(theme)

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Avatar size="sm" aria-hidden="true">
              <AvatarFallback>{initials(viewer.name)}</AvatarFallback>
            </Avatar>
            <span className="brand-text">
              <strong>
                <span className="visually-hidden">Account: </span>
                {viewer.name ?? "Signed in"}
              </strong>{" "}
              <span>{viewer.role}</span>
            </span>
            <ChevronsUpDownIcon className="menu-chevron" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Appearance</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={preference} onValueChange={(value) => setTheme(value as Theme)}>
                {themeChoices.map((choice) => (
                  <DropdownMenuRadioItem key={choice.value} value={choice.value}>
                    {choice.icon}
                    {choice.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut(href)}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
