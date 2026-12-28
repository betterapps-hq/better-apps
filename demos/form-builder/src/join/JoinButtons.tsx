import { Button, FieldError } from "@buildkitgg/shadcn"
import { refusalWords } from "../lib/refusalWords"
import { useAction } from "../lib/useAction"
import { authClient } from "../session/authClient"
import { joinTeam } from "./joinTeam"

/** Says yes or no to an invitation, for whoever is signed in with its address. */
export function JoinButtons({ invitationId, email }: { invitationId: string; email: string }) {
  const { isPending, writeError, run } = useAction()

  async function decline() {
    if (await run(() => authClient.organization.rejectInvitation({ invitationId }))) {
      window.location.assign("/")
    }
  }

  return (
    <div className="stack gap-3">
      <p className="muted">You’re signed in as {email}.</p>
      {writeError && <FieldError role="alert">{refusalWords(writeError)}</FieldError>}
      <Button
        className="button-wide button-big"
        aria-disabled={isPending}
        onClick={() => void run(() => joinTeam(invitationId))}
      >
        Join the team
      </Button>
      <Button variant="ghost" className="button-wide button-quiet" onClick={() => void decline()}>
        No, thanks
      </Button>
    </div>
  )
}
