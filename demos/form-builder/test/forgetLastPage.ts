import { toast } from "@buildkitgg/shadcn"
import { authClient } from "../src/session/authClient"
import { alerts } from "../src/ui"

/** Makes the browser a new one: what the last page said is gone, and nothing knows yet who's signed in. */
export function forgetLastPage(): void {
  toast.close()
  alerts.dismissAll()
  window.sessionStorage.clear()
  // Better Auth keeps this outside the page.
  authClient.$store.atoms.session!.set({ data: null, error: null, isPending: true, isRefetching: false })
  authClient.$store.notify("$sessionSignal")
}
