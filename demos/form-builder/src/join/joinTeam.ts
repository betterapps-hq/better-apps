import { authClient } from "../session/authClient"

/** Accepts an invitation, and opens the organization's forms. */
export async function joinTeam(invitationId: string): Promise<void> {
  await authClient.organization.acceptInvitation({ invitationId })
  // A full load, so nothing loaded before they joined stays in the browser.
  window.location.assign("/")
}
