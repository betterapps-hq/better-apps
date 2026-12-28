import type { Decorator } from "@storybook/react-vite"
import { createMemoryHistory, RouterContextProvider } from "@tanstack/react-router"
import { useState, type ReactNode } from "react"
import { getRouter } from "../src/router"
import { AppShell } from "../src/shell/AppShell"
import { appOrigin } from "../test/origins"

interface InAppProps {
  children: ReactNode
}

function InApp({ children }: InAppProps) {
  const [router] = useState(() => {
    const created = getRouter()
    created.update({ ...created.options, history: createMemoryHistory(), origin: appOrigin })
    return created
  })
  return (
    <RouterContextProvider router={router}>
      <AppShell>{children}</AppShell>
    </RouterContextProvider>
  )
}

/** Gives a part of a page what it finds around it in the app: links, the features' client, tooltips and toasts. */
export const inApp: Decorator = (Story) => (
  <InApp>
    <Story />
  </InApp>
)
