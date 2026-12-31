import { Button } from "@buildkitgg/shadcn"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import { authClient } from "../session/authClient"

interface OtherAccountProps {
  /** The address the invitation is for, and the one that's signed in. */
  invited: string
  signedIn: string
}

/** For someone who opens an invitation while they're signed in with another address. */
export function OtherAccount({ invited, signedIn }: OtherAccountProps) {
  const { isPending, writeError, run } = useAction()
  useRefusal(writeError)

  async function signOut() {
    if (await run(() => authClient.signOut())) {
      window.location.reload()
    }
  }

  return (
    <div className="stack gap-3">
      <p>
        This invitation is for {invited}, and you’re signed in as {signedIn}.
      </p>
      <Button className="button-wide button-big" aria-disabled={isPending} onClick={() => void signOut()}>
        Sign out and go on
      </Button>
    </div>
  )
}
