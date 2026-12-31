import { organizationClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"

/** Better Auth's organizations, from the browser. A call that doesn't work throws, with what to tell people. */
export const authClient = createAuthClient({
  plugins: [organizationClient()],
  fetchOptions: {
    throw: true,
    customFetchImpl: async (input, init) =>
      fetch(input, init).catch(() => {
        throw new Error("Check your connection and try again.")
      }),
    // By itself it throws only the response's status, such as "401".
    onError: ({ error }) => {
      throw new Error(error.message || "That didn’t work. Try again in a moment.")
    }
  }
})
