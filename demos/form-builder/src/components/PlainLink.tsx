import type { ComponentProps } from "react"

/** A link that isn't one of the app's own pages, such as a download, for a menu item to be. */
export function PlainLink({ children, ...props }: ComponentProps<"a">) {
  return <a {...props}>{children}</a>
}
