import { getThemeInitScript } from "@buildkitgg/shadcn-theme"
import { createRootRoute, HeadContent, Outlet, Scripts, useRouter } from "@tanstack/react-router"
import { useEffect, type ReactNode } from "react"
import { getTimeZone } from "../lib/timeZone.functions"
import { timeZoneCookie } from "../lib/timeZoneCookie"
import { AppShell } from "../shell/AppShell"
import { theme, themeOptions } from "../ui"
import styles from "../styles.css?url"

export const Route = createRootRoute({
  loader: async () => ({ timeZone: await getTimeZone() }),
  staleTime: Number.POSITIVE_INFINITY,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Better Forms" },
      {
        name: "description",
        content: "Make a form in a minute or two, share its link, and read every answer in one place."
      }
    ],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }
    ],
    // Applies the saved appearance before the first paint, so a dark page never flashes light.
    scripts: [{ children: getThemeInitScript(themeOptions) }]
  }),
  shellComponent: RootDocument,
  component: Root
})

function Root() {
  useBrowserTimeZone()
  return <Outlet />
}

/** Tells the server the browser's time zone, and writes the page's times again when it had another. */
function useBrowserTimeZone() {
  const router = useRouter()
  const { timeZone } = Route.useLoaderData()
  useEffect(() => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (own !== timeZone) {
      document.cookie = `${timeZoneCookie}=${encodeURIComponent(own)}; path=/; max-age=31536000; samesite=lax`
      void router.invalidate()
    }
  }, [router, timeZone])
}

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
        <AppShell>{children}</AppShell>
        <Scripts />
      </body>
    </html>
  )
}
