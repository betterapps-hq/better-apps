import { redirect } from "@tanstack/react-router"
import { toSignIn } from "./sign-in-redirect"
import type { Viewer } from "./viewer.functions"

interface PageLoad {
  /** The root route's load, which reads who the page is for. */
  parentMatchPromise: Promise<{ loaderData?: Viewer | null | undefined }>
  location: { href: string }
}

/** Sends someone signed out to the sign-in page, and someone who isn't in an organization to where they can make one. */
export async function requireOrganization({ parentMatchPromise, location }: PageLoad): Promise<void> {
  const { loaderData: viewer } = await parentMatchPromise
  if (!viewer) {
    throw toSignIn(location)
  }
  if (!viewer.organization) {
    throw redirect({ to: "/organizations/new" })
  }
}
