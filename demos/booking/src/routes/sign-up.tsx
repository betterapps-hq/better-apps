import { Button, FieldError, FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState, type FormEvent } from "react"
import { TextField } from "../components/TextField"
import { authRequest } from "../session/authRequest"
import { createOrganization } from "../session/createOrganization"
import { SignInFrame } from "../session/SignInFrame"
import { getViewer } from "../session/viewer.functions"

export const Route = createFileRoute("/sign-up")({
  loader: async () => {
    const viewer = await getViewer()
    if (viewer?.organization) {
      throw redirect({ to: "/" })
    }
    return { hasAccount: viewer !== null }
  },
  head: () => ({ meta: [{ title: "Sign up | Better Booking" }] }),
  component: SignUp
})

function SignUp() {
  const loaded = Route.useLoaderData()
  const [hasAccount, setHasAccount] = useState(loaded.hasAccount)
  const action = hasAccount ? "Create organization" : "Create account"
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [organization, setOrganization] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)

  async function signUp(): Promise<string | null> {
    if (!hasAccount) {
      const failure = await authRequest("sign-up/email", { name, email, password })
      if (failure) {
        return failure
      }
      setHasAccount(true)
    }
    return createOrganization(organization)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isBusy) {
      return
    }
    setBusy(true)
    setError(null)
    const failure = await signUp()
    if (failure) {
      setError(failure)
      setBusy(false)
      return
    }
    window.location.assign("/")
  }

  return (
    <SignInFrame
      title={hasAccount ? "Name your organization" : "Create your account"}
      about="Take bookings for lessons, calls and classes."
    >
      <form onSubmit={(event) => void handleSubmit(event)}>
        <FieldGroup>
          {!hasAccount && (
            <>
              <TextField label="Your name" autoComplete="name" required value={name} onChange={setName} />
              <TextField
                label="Email"
                type="email"
                autoComplete="username"
                placeholder="you@example.com"
                required
                value={email}
                onChange={setEmail}
              />
              <TextField
                label="Password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                hint="At least 8 characters."
                required
                value={password}
                onChange={setPassword}
              />
            </>
          )}
          <TextField
            label="Organization name"
            autoComplete="organization"
            hint="People see it on your booking pages."
            maxLength={80}
            required
            value={organization}
            onChange={setOrganization}
          />
          {error && <FieldError role="alert">{error}</FieldError>}
          <div className="stack gap-3">
            <Button type="submit" aria-disabled={isBusy}>
              {isBusy ? "Creating" : action}
            </Button>
            {!hasAccount && (
              <p className="sign-in-switch">
                Have an account already?{" "}
                <Link to="/sign-in" className="text-link">
                  Sign in
                </Link>
              </p>
            )}
          </div>
        </FieldGroup>
      </form>
    </SignInFrame>
  )
}
