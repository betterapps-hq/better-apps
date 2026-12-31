import { anonymousClient, organizationClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"

/** Better Auth in the browser, on whichever host the page is. A call that's refused throws, with the reason. */
export const authClient = createAuthClient({
  plugins: [organizationClient(), anonymousClient()],
  fetchOptions: {
    throw: true,
    // By itself it throws only the response's status, such as "401".
    onError: ({ error }) => {
      throw new Error(error.message || "That didn’t work. Try again in a moment.")
    }
  }
})
