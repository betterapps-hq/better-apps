import { Button, FieldError, InputGroup, InputGroupAddon, InputGroupInput } from "@buildkitgg/shadcn"
import { MailIcon } from "lucide-react"
import { useState, type FormEvent } from "react"
import { useAction } from "../lib/useAction"
import type { InvitedRole } from "../spaces/roles"
import { inviteByEmail } from "../spaces/spaces.functions"

interface EmailInviteProps {
  role: InvitedRole
}

/** Emails someone the link for a role. */
export function EmailInvite({ role }: EmailInviteProps) {
  const [email, setEmail] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useAction()

  async function send(event: FormEvent) {
    event.preventDefault()
    setError(null)
    const sent = await run(async () => inviteByEmail({ data: { email, role } }), {
      done: `Link sent to ${email}`,
      onRefused: setError
    })
    if (sent) {
      setEmail("")
    }
  }

  return (
    <form className="email-invite" onSubmit={(event) => void send(event)}>
      <InputGroup>
        <InputGroupAddon>
          <MailIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="email"
          required
          aria-label="Email address"
          placeholder="Email this link to someone"
          autoComplete="off"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </InputGroup>
      <Button type="submit" size="lg" variant="outline" aria-disabled={isBusy}>
        <span className="on-desktop">Send link</span>
        <span className="on-phone">Send</span>
      </Button>
      {error && <FieldError role="alert">{error}</FieldError>}
    </form>
  )
}
