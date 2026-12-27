import { Toaster, TooltipProvider } from "@buildkitgg/shadcn"
import { ModalRenderer } from "@buildkitgg/shadcn-modals-manager"
import type { ReactNode } from "react"
import { modals } from "../ui"

interface AppShellProps {
  children: ReactNode
}

/** What's around every page: its tooltips, confirmations and toasts. */
export function AppShell({ children }: AppShellProps) {
  return (
    <TooltipProvider>
      {children}
      <ModalRenderer manager={modals} />
      <Toaster />
    </TooltipProvider>
  )
}
