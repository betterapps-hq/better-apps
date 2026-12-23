import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router"
import type { ReactNode } from "react"
import styles from "../styles.css?url"

const fonts =
  "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400..700&family=Petrona:ital,wght@0,400..700;1,400..700&display=swap"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Letters" },
      { name: "description", content: "Write a letter with other people, and see where each of them is writing." }
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: fonts },
      { rel: "stylesheet", href: styles }
    ]
  }),
  component: Outlet,
  shellComponent: RootDocument
})

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
