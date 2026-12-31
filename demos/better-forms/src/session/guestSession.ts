import { authClient } from "./authClient"

/**
 * Gives this browser a session to upload files with. People who answer don't have accounts, so it's an anonymous one.
 * Whoever is signed in already stays who they are.
 */
export async function startGuestSession(): Promise<void> {
  if (!(await authClient.getSession())) {
    await authClient.signIn.anonymous()
  }
}
