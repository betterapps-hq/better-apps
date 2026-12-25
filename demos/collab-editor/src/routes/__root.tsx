import { Toaster, TooltipProvider } from "@buildkitgg/shadcn"
import { ModalRenderer } from "@buildkitgg/shadcn-modals-manager"
import { getThemeInitScript } from "@buildkitgg/shadcn-theme"
import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router"
import { useEffect, type ReactNode } from "react"
import { modals, theme, themeOptions } from "../ui"
import styles from "../styles.css?url"

const fonts =
  "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400..700&family=Petrona:ital,wght@0,400..700;1,400..700&display=swap"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Better Pages" },
      { name: "description", content: "Write pages together, and see every word as it’s written." }
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: fonts },
      { rel: "stylesheet", href: styles },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }
    ],
    // Applies the saved appearance before the first paint, so a dark page never flashes light.
    scripts: [{ children: getThemeInitScript(themeOptions) }]
  }),
  shellComponent: RootDocument
})

interface RootDocumentProps {
  children: ReactNode
}

function RootDocument({ children }: RootDocumentProps) {
  // Applies the saved appearance to the document, and follows the system's while that's the choice.
  useEffect(() => theme.start(), [])
  return (
    // The theme script sets the theme's class and color scheme on <html> before React hydrates it.
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <TooltipProvider>
          {children}
          <ModalRenderer manager={modals} />
          <Toaster />
        </TooltipProvider>
        <Scripts />
      </body>
    </html>
  )
}
