import { authClient } from "./authClient"

/**
 * Gives this browser a session to keep a guest's bookings and files with. Guests don't have accounts, so it's an
 * anonymous one. Whoever is signed in already stays who they are.
 */
export async function startGuestSession(): Promise<void> {
  if (!(await authClient.getSession())) {
    await authClient.signIn.anonymous()
  }
}
