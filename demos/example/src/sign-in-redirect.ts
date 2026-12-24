import { redirect } from "@tanstack/react-router"

/**
 * Sends someone signed out to the sign-in page, which brings them back to where they were going. It's a full load, so
 * nothing stays in the browser from a session that ended while the app was open.
 */
export function toSignIn(location: { href: string }) {
  return redirect({ to: "/sign-in", search: { redirect: location.href }, reloadDocument: true })
}
