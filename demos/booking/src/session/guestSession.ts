import { authRequest } from "./authRequest"

/**
 * Gives this browser a session to keep a guest's bookings and files with. Guests don't have accounts, so it's an
 * anonymous one. Whoever is signed in already stays who they are.
 */
export async function startGuestSession(): Promise<void> {
  const current: unknown = await fetch("/api/auth/get-session").then((response) => response.json())
  if (current) {
    return
  }
  const problem = await authRequest("sign-in/anonymous")
  if (problem) {
    throw new Error(problem)
  }
}
