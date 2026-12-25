import { anonymousClient, organizationClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"

/** Better Auth in the browser, on whichever host the page is. A call that's refused throws, with the reason. */
export const authClient = createAuthClient({
  plugins: [organizationClient(), anonymousClient()],
  fetchOptions: { throw: true }
})
