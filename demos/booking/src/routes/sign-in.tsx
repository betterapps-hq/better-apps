import { Button, FieldError, FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState, type FormEvent } from "react"
import { TextField } from "../components/TextField"
import { authRequest } from "../session/authRequest"
import { DemoAccounts } from "../session/DemoAccounts"
import { SignInFrame } from "../session/SignInFrame"
import { sitePath } from "../session/sitePath"
import { getDemoAccounts, getViewer } from "../session/viewer.functions"

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/" }),
  loader: async ({ deps }) => {
    // Someone who's signed in already has nothing to do here.
    if (await getViewer()) {
      throw redirect({ href: deps.returnTo })
    }
    return { ...deps, demo: await getDemoAccounts() }
  },
  head: () => ({ meta: [{ title: "Sign in | Better Booking" }] }),
  component: SignIn
})

function SignIn() {
  const { returnTo, demo } = Route.useLoaderData()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)

  async function signIn(asEmail: string, asPassword: string) {
    if (isBusy) {
      return
    }
    setBusy(true)
    setError(null)
    const failure = await authRequest("sign-in/email", { email: asEmail, password: asPassword })
    if (failure) {
      setError(failure)
      setBusy(false)
      return
    }
    // A full load, so nothing loaded for a visitor stays in the browser.
    window.location.assign(returnTo)
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void signIn(email, password)
  }

  return (
    <SignInFrame
      title="Sign in to your account"
      about="Manage your calendar, bookings and classes."
      below={demo && <DemoAccounts people={demo.people} onSignIn={(asEmail) => void signIn(asEmail, demo.password)} />}
    >
      <form onSubmit={handleSubmit}>
        <FieldGroup>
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
            autoComplete="current-password"
            required
            value={password}
            onChange={setPassword}
          />
          {error && <FieldError role="alert">{error}</FieldError>}
          <div className="stack gap-3">
            {/* aria-disabled rather than disabled, so the button keeps focus while it works. */}
            <Button type="submit" aria-disabled={isBusy}>
              {isBusy ? "Signing in" : "Sign in"}
            </Button>
            <p className="sign-in-switch">
              Don’t have an account?{" "}
              <Link to="/sign-up" className="text-link">
                Sign up
              </Link>
            </p>
          </div>
        </FieldGroup>
      </form>
    </SignInFrame>
  )
}
