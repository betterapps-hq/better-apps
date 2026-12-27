import { Toaster, TooltipProvider } from "@buildkitgg/shadcn"
import { ModalRenderer } from "@buildkitgg/shadcn-modals-manager"
import type { ReactNode } from "react"
import { modals } from "../ui"

interface AppFrameProps {
  children: ReactNode
}

/** What's around every page: the way past its menus, tooltips, confirmations and short messages. */
export function AppFrame({ children }: AppFrameProps) {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <TooltipProvider>
        {children}
        <ModalRenderer manager={modals} />
        <Toaster />
      </TooltipProvider>
    </>
  )
}
