import { FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState } from "react"
import { TextField } from "../components/TextField"
import { getAccount } from "../session/account.functions"
import { authRequest } from "../session/authRequest"
import { DemoAccounts } from "../session/DemoAccounts"
import { getDemoAccounts } from "../session/demoAccounts.functions"
import { EntryFrame } from "../session/EntryFrame"
import { sitePath } from "../session/sitePath"
import { SubmitButton } from "../session/SubmitButton"
import { useSubmit } from "../session/useSubmit"

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/" }),
  loader: async ({ deps }) => {
    // Someone with an account who's signed in has nothing to do here. A guest can still sign in to theirs.
    const account = await getAccount()
    if (account && !account.isGuest) {
      throw redirect({ href: deps.returnTo })
    }
    return { ...deps, demo: await getDemoAccounts() }
  },
  head: () => ({ meta: [{ title: "Sign in | Better Pages" }] }),
  component: SignIn
})

function SignIn() {
  const { returnTo, demo } = Route.useLoaderData()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const { error, isBusy, submit, onSubmit } = useSubmit()
  // A full load, so nothing loaded for a visitor stays in the browser.
  const enter = () => window.location.assign(returnTo)

  return (
    <EntryFrame
      title="Write it together"
      about="Everyone on the same page at once. You see every word as it’s written."
    >
      <form onSubmit={onSubmit(() => authRequest("sign-in/email", { email, password }), enter)}>
        <FieldGroup>
          <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={setEmail} />
          <div className="with-aside">
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={setPassword}
            />
            <Link to="/forgot-password" className="text-link">
              Forgot password?
            </Link>
          </div>
          <SubmitButton isBusy={isBusy} error={error}>
            {isBusy ? "Signing in…" : "Sign in"}
          </SubmitButton>
          <p className="entry-switch">
            New here?{" "}
            <Link to="/sign-up" search={{ redirect: returnTo === "/" ? undefined : returnTo }} className="text-link">
              Create an account
            </Link>
          </p>
        </FieldGroup>
      </form>
      {demo && (
        <DemoAccounts
          people={demo.people}
          onSignIn={(as) =>
            void submit(() => authRequest("sign-in/email", { email: as, password: demo.password }), enter)
          }
        />
      )}
    </EntryFrame>
  )
}
