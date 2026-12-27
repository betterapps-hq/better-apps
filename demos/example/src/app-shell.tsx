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
  ReceiptTextIcon,
  SunIcon
} from "lucide-react"
import { useEffect, type ReactNode } from "react"
import type { App } from "./app-types"
import { alerts, modals, theme } from "./ui"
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
  return viewer ? <WorkspaceFrame viewer={viewer}>{children}</WorkspaceFrame> : <VisitorFrame>{children}</VisitorFrame>
}

/** The app's frame: a sidebar with the app's sections and the signed-in person, and a header over each page. */
function WorkspaceFrame({ viewer, children }: { viewer: Viewer; children: ReactNode }) {
  return (
    <SidebarProvider>
      <AppSidebar viewer={viewer} />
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

/** The frame for someone signed out, who only gets to what was shared with them. */
function VisitorFrame({ children }: { children: ReactNode }) {
  const { href } = useLocation()
  return (
    <div className="visitor">
      <header className="app-header">
        <BrandMark />
        <strong>Better Invoices</strong>
        <Button
          render={<Link to="/sign-in" search={{ redirect: href }} />}
          nativeButton={false}
          variant="outline"
          size="sm"
        >
          Sign in
        </Button>
      </header>
      <main id="main" tabIndex={-1} className="page">
        <AlertRegion manager={alerts} label="Messages" />
        {children}
      </main>
    </div>
  )
}

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <ReceiptTextIcon size={16} />
    </span>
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

function AppSidebar({ viewer }: { viewer: Viewer }) {
  const { pathname } = useLocation()
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link to="/invoices" />} tooltip="Invoices">
              <BrandMark />
              <span className="brand-text">
                <strong>Better Invoices</strong>
                <span>Better Apps example</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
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
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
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

/** The way back to the list from an invoice. Every page says what it is in its own heading. */
function BackLink() {
  const invoice = useMatch({ from: "/invoices/$invoiceId", shouldThrow: false })
  return invoice ? (
    <Link to="/invoices" className="back-link">
      <ArrowLeftIcon aria-hidden="true" />
      All invoices
    </Link>
  ) : null
}

const themeChoices: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: "light", label: "Light", icon: <SunIcon /> },
  { value: "dark", label: "Dark", icon: <MoonIcon /> },
  { value: "system", label: "System", icon: <MonitorIcon /> }
]

/** The signed-in person, with their appearance and a way to sign out. */
function AccountMenu({ viewer }: { viewer: Viewer }) {
  const { href } = useLocation()
  const { theme: preference, setTheme } = useTheme(theme)

  async function signOut() {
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
    window.location.assign(href)
  }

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
              <span>{viewer.isOwner ? "Workspace owner" : (viewer.role ?? "Member")}</span>
            </span>
            <ChevronsUpDownIcon className="account-chevron" />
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
            <DropdownMenuItem onClick={() => void signOut()}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
