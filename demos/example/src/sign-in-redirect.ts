import { redirect } from "@tanstack/react-router"

/** Sends someone signed out to the sign-in page, which brings them back to where they were going. */
export function toSignIn(location: { href: string }) {
  return redirect({ to: "/sign-in", search: { redirect: location.href } })
}
