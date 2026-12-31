import { authRequest } from "../session/authRequest"
import { alerts } from "../ui"

export async function signOut(): Promise<void> {
  const failure = await authRequest("sign-out")
  if (failure) {
    alerts.error({ id: "change", title: failure })
    return
  }
  // A full load, so nothing loaded for them stays in the browser.
  window.location.assign("/sign-in")
}
