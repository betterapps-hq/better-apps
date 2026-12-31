import { Toaster, TooltipProvider } from "@buildkitgg/shadcn"
import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { ModalRenderer } from "@buildkitgg/shadcn-modals-manager"
import type { ReactNode } from "react"
import { alerts, modals } from "../ui"

/** What every page can open over itself: confirmations, what was refused, and notes about what happened. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <div className="alerts">
        <AlertRegion manager={alerts} label="Messages" />
      </div>
      {children}
      <ModalRenderer manager={modals} />
      <Toaster />
    </TooltipProvider>
  )
}
