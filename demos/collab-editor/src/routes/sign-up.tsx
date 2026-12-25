import { FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState } from "react"
import { TextField } from "../components/TextField"
import { getAccount } from "../session/account.functions"
import { authRequest } from "../session/authRequest"
import { EntryFrame } from "../session/EntryFrame"
import { NewPasswordField } from "../session/NewPasswordField"
import { sitePath } from "../session/sitePath"
import { SubmitButton } from "../session/SubmitButton"
import { useSubmit } from "../session/useSubmit"

export const Route = createFileRoute("/sign-up")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sitePath(search.redirect)
  }),
  loaderDeps: ({ search }) => ({ returnTo: search.redirect ?? "/" }),
  loader: async ({ deps }) => {
    const account = await getAccount()
    if (account && !account.isGuest) {
      throw redirect({ href: deps.returnTo })
    }
    return { ...deps, isGuest: account !== null }
  },
  head: () => ({ meta: [{ title: "Create an account | Better Pages" }] }),
  component: SignUp
})

function SignUp() {
  const { returnTo, isGuest } = Route.useLoaderData()
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const { error, isBusy, onSubmit } = useSubmit()
  return (
    <EntryFrame
      title="Create your account"
      about={
        isGuest ? "You keep the spaces you’re in, on every device." : "Start a space, and invite people with a link."
      }
    >
      <form
        onSubmit={onSubmit(
          () => authRequest("sign-up/email", { name, email, password }),
          () => window.location.assign(returnTo)
        )}
      >
        <FieldGroup>
          <TextField label="Your name" autoComplete="name" maxLength={60} required value={name} onChange={setName} />
          <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={setEmail} />
          <NewPasswordField label="Password" value={password} onChange={setPassword} />
          <SubmitButton isBusy={isBusy} error={error}>
            {isBusy ? "Creating your account…" : "Create account"}
          </SubmitButton>
          <p className="entry-switch">
            Have an account?{" "}
            <Link to="/sign-in" search={{ redirect: returnTo === "/" ? undefined : returnTo }} className="text-link">
              Sign in
            </Link>
          </p>
        </FieldGroup>
      </form>
    </EntryFrame>
  )
}
