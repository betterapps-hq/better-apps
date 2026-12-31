import { anonymousClient, organizationClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"

/** What some refusals mean here, in place of Better Auth's own words. */
const refusals: Record<string, string | undefined> = {
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: "They’re on the team already.",
  INVITATION_NOT_FOUND: "That invitation doesn’t work anymore. Ask for a new one.",
  MEMBER_NOT_FOUND: "They aren’t on the team anymore.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "That email has an account already. Sign in instead.",
  INVALID_PASSWORD: "That isn’t your password now.",
  INVALID_EMAIL_OR_PASSWORD: "That email and password don’t match."
}

/** Better Auth in the browser, on whichever host the page is. A call that's refused throws, with the reason. */
export const authClient = createAuthClient({
  plugins: [organizationClient(), anonymousClient()],
  fetchOptions: {
    throw: true,
    // By itself it throws only the response's status, such as "401".
    onError: ({ error }) => {
      throw new Error(refusals[error.code] ?? (error.message || "That didn’t work. Try again in a moment."))
    }
  }
})
